import { Router } from "express";
import { getDb } from "./db";
import { dispararAniversariantes, dispararInadimplentes, enviarAniversarioIndividual } from "./emailAutomacao";

const router = Router();

// QR para conectar o (48) 99210-8365 na Evolution v2 à distância (link mandado por WhatsApp).
// Só com o token; some quando conecta.
router.get("/wa-qr/475fe92822fe3d3a", async (_req, res) => {
  const B = (process.env.EVOLUTION_V2_URL || "http://31.97.85.41:8081").replace(/\/+$/, "");
  const H = { apikey: process.env.EVOLUTION_API_KEY || "" };
  let corpo = "";
  try {
    const st: any = await (await fetch(`${B}/instance/connectionState/whatsapp-2`, { headers: H, signal: AbortSignal.timeout(10000) })).json();
    if ((st?.instance?.state || st?.state) === "open") {
      corpo = `<h1 style="color:green">CONECTADO ✅</h1><p>Pode fechar.</p>`;
    } else {
      const q: any = await (await fetch(`${B}/instance/connect/whatsapp-2`, { headers: H, signal: AbortSignal.timeout(20000) })).json();
      corpo = q?.base64
        ? `<h2>WhatsApp Barcellos (48) 99210-8365</h2><p>No celular da Barcellos: WhatsApp → Aparelhos conectados → Conectar aparelho → aponte para este QR.</p><img src="${q.base64}" style="width:min(90vw,380px)"><p><b>Depois de escanear, NÃO atualize esta página</b>: espere o celular terminar de conectar (até 1 minuto).</p><p>Se o QR vencer antes de escanear, toque em <a href="">Gerar novo QR</a>.</p>`
        : `<p>Gerando QR… aguarde.</p>`;
    }
  } catch (e: any) { corpo = `<p>Erro: ${String(e?.message || e)}</p>`; }
  res.set("Cache-Control", "no-store").type("html").send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QR WhatsApp Barcellos</title></head><body style="font-family:sans-serif;text-align:center;padding:16px">${corpo}</body></html>`);
});

async function getConn() {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  return (db as any).session?.client;
}

// Listar automações
router.get("/email-automacoes", async (_req, res) => {
  try {
    const conn = await getConn();
    const [rows]: any = await conn.execute(
      `SELECT a.*, t.nome as templateNome 
       FROM email_automacoes a 
       LEFT JOIN email_templates t ON t.id = a.templateId
       ORDER BY a.id`
    );
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Atualizar automação (ativar/desativar, trocar template, horário)
router.put("/email-automacoes/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { ativo, templateId, horario, nome } = req.body;
    const conn = await getConn();
    const sets: string[] = [];
    const vals: any[] = [];
    if (ativo !== undefined) { sets.push("ativo = ?"); vals.push(ativo ? 1 : 0); }
    if (templateId !== undefined) { sets.push("templateId = ?"); vals.push(templateId); }
    if (horario !== undefined) { sets.push("horario = ?"); vals.push(horario); }
    if (nome !== undefined) { sets.push("nome = ?"); vals.push(nome); }
    if (sets.length === 0) return res.status(400).json({ error: "Nenhum campo para atualizar" });
    vals.push(id);
    await conn.execute(`UPDATE email_automacoes SET ${sets.join(", ")} WHERE id = ?`, vals);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Disparar manualmente agora
router.post("/email-automacoes/:id/disparar-agora", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const conn = await getConn();
    const [[auto]]: any = await conn.execute("SELECT * FROM email_automacoes WHERE id = ?", [id]);
    if (!auto) return res.status(404).json({ error: "Automação não encontrada" });

    // Resetar ultimoDisparo para permitir reenvio manual mesmo que já tenha disparado hoje
    await conn.execute("UPDATE email_automacoes SET ultimoDisparo = NULL WHERE id = ?", [id]);

    // Responder imediatamente e disparar em background
    res.json({ ok: true, mensagem: "Disparo iniciado em background" });

    const { instancia } = req.body || {};
    (async () => {
      if (auto.tipo === "ANIVERSARIO") {
        await dispararAniversariantes(instancia || undefined);
      } else if (auto.tipo === "INADIMPLENCIA") {
        await dispararInadimplentes();
      }
    })().catch(console.error);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Reenviar aniversariantes que falharam nos últimos N dias (reprocessa por telefone)
router.post("/email-automacoes/reenviar-falhas-aniversario", async (req, res) => {
  try {
    const { dias = 7, instancia, hoje } = req.body || {};
    const conn = await getConn();

    // Busca envios de aniversário com erro — só de hoje (Brasília) ou dos últimos N dias.
    // Pula quem já recebeu com sucesso depois da falha.
    const hojeStr = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const [falhas]: any = await conn.execute(
      `SELECT DISTINCT w.telefone, w.nome
       FROM whatsapp_envios w
       WHERE w.tipo = 'ANIVERSARIO'
         AND w.status = 'ERRO'
         AND ${hoje ? "DATE(w.createdAt) = ?" : "w.createdAt >= DATE_SUB(NOW(), INTERVAL ? DAY)"}
         AND NOT EXISTS (
           SELECT 1 FROM whatsapp_envios ok
           WHERE ok.tipo = 'ANIVERSARIO' AND ok.status = 'ENVIADO'
             AND ok.telefone = w.telefone AND ok.createdAt >= w.createdAt
         )`,
      [hoje ? hojeStr : dias]
    );

    if (!falhas || falhas.length === 0) {
      return res.json({ ok: true, mensagem: "Nenhuma falha encontrada para reenvio", total: 0 });
    }

    res.json({ ok: true, mensagem: `Reenviando ${falhas.length} mensagens em background...`, total: falhas.length });

    (async () => {
      let sucessos = 0;
      let erros = 0;
      for (const f of falhas) {
        // Busca clienteId pelo telefone
        const [clienteRows]: any = await conn.execute(
          `SELECT id FROM clientes WHERE (celular = ? OR telefone = ?) AND LOWER(status) = 'ativo' LIMIT 1`,
          [f.telefone, f.telefone]
        );
        if (!clienteRows?.length) {
          // Tenta sem DDI
          const telSemDDI = f.telefone.replace(/^55/, '');
          const [clienteRows2]: any = await conn.execute(
            `SELECT id FROM clientes WHERE (REGEXP_REPLACE(celular,'[^0-9]','') LIKE ? OR REGEXP_REPLACE(telefone,'[^0-9]','') LIKE ?) AND LOWER(status) = 'ativo' LIMIT 1`,
            [`%${telSemDDI}`, `%${telSemDDI}`]
          );
          if (!clienteRows2?.length) { erros++; console.log(`[ReenvioAniv] ${f.nome} (${f.telefone}): cliente ativo não encontrado`); continue; }
          const resultado = await enviarAniversarioIndividual(clienteRows2[0].id, instancia || undefined);
          resultado.sucesso ? sucessos++ : erros++;
          console.log(`[ReenvioAniv] ${f.nome} (${f.telefone}): ${resultado.mensagem}`);
        } else {
          const resultado = await enviarAniversarioIndividual(clienteRows[0].id, instancia || undefined);
          resultado.sucesso ? sucessos++ : erros++;
          console.log(`[ReenvioAniv] ${f.nome} (${f.telefone}): ${resultado.mensagem}`);
        }
        await new Promise(r => setTimeout(r, 3000));
      }
      console.log(`[ReenvioAniv] Concluído: ${sucessos} ok, ${erros} erros`);
    })().catch(console.error);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Reenviar aniversário para um telefone específico
router.post("/email-automacoes/reenviar-aniversario-telefone", async (req, res) => {
  try {
    const { telefone, instancia } = req.body;
    if (!telefone) return res.status(400).json({ error: "telefone obrigatório" });
    const conn = await getConn();

    // Busca clienteId pelo telefone
    const [rows]: any = await conn.execute(
      `SELECT id FROM clientes WHERE (celular = ? OR telefone = ?) AND LOWER(status) = 'ativo' LIMIT 1`,
      [telefone, telefone]
    );
    let clienteId: number | null = null;
    if (rows?.length) {
      clienteId = rows[0].id;
    } else {
      const telSemDDI = String(telefone).replace(/^55/, '');
      const [rows2]: any = await conn.execute(
        `SELECT id FROM clientes WHERE (REGEXP_REPLACE(celular,'[^0-9]','') LIKE ? OR REGEXP_REPLACE(telefone,'[^0-9]','') LIKE ?) AND LOWER(status) = 'ativo' LIMIT 1`,
        [`%${telSemDDI}`, `%${telSemDDI}`]
      );
      if (rows2?.length) clienteId = rows2[0].id;
    }

    if (!clienteId) return res.status(404).json({ error: "Cliente não encontrado para este telefone" });

    res.json({ ok: true, mensagem: "Reenvio iniciado" });
    (async () => {
      await enviarAniversarioIndividual(clienteId!, instancia || undefined);
    })().catch(console.error);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Estatísticas de aniversariantes do dia
router.get("/email-automacoes/aniversariantes-hoje", async (_req, res) => {
  try {
    const conn = await getConn();
    const hoje = new Date();
    const dia = hoje.getDate();
    const mes = hoje.getMonth() + 1;
    const [rows]: any = await conn.execute(
      `SELECT nome, email, dataNascimento FROM clientes 
       WHERE email IS NOT NULL AND email != '' 
       AND DAY(dataNascimento) = ? AND MONTH(dataNascimento) = ?
       AND LOWER(status) = 'ativo'
       ORDER BY nome`,
      [dia, mes]
    );
    res.json({ total: rows.length, clientes: rows });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Estatísticas de inadimplentes com e-mail
router.get("/email-automacoes/inadimplentes-com-email", async (_req, res) => {
  try {
    const conn = await getConn();
    const [rows]: any = await conn.execute(
      `SELECT COUNT(DISTINCT i.cpf) as total
       FROM inadimplentes i
       INNER JOIN clientes c ON c.cpf = i.cpf
       WHERE (i.status IS NULL OR i.status = '' OR i.status = 'pendente' OR i.status = 'em_aberto')
       AND c.email IS NOT NULL AND c.email != ''`
    );
    res.json({ total: rows[0]?.total || 0 });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
