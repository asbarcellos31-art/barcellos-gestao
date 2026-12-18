import { Router } from "express";
import { getPool } from "./sharedPool";

// Sincroniza os leads da agente de vendas (Fernanda Barcellos, VPS Hostinger) no CRM Leads.
// Chamado pelo servidor da agente com o token VENDEDORA_SYNC_TOKEN.
// Regras: casa por origem + telefone (dígitos); status só avança (nunca volta) e nunca mexe em
// ENVIADO/FECHAMENTO/RECUSADO já lançados; a observação da agente fica entre [AGENTE] e [/AGENTE],
// preservando o que a Fernanda escrever fora desse bloco.

const router = Router();
const ORDEM: Record<string, number> = { AGUARDANDO: 0, "SEM CONTATO": 1, "EM CONTATO": 2, "PAROU DE RESPONDER": 2, AGENDAMENTO: 3, ENVIADO: 4, FECHAMENTO: 5 };
const TRAVADOS = new Set(["ENVIADO", "FECHAMENTO", "RECUSADO"]);
const INI = "[AGENTE]", FIM = "[/AGENTE]";

type LeadSync = { origem: string; nome: string; telefone: string; cidade?: string; status: string; bloco: string; data?: string; vendedor?: string; numeroErrado?: boolean };

function mesclarObs(atual: string | null, bloco: string): string {
  const txt = atual ?? "";
  const i = txt.indexOf(INI), f = txt.indexOf(FIM);
  const fora = i >= 0 && f > i ? (txt.slice(0, i) + txt.slice(f + FIM.length)).trim() : txt.trim();
  return `${INI}\n${bloco.trim()}\n${FIM}${fora ? "\n\n" + fora : ""}`;
}

router.post("/vendedora/crm-sync", async (req, res) => {
  const token = process.env.VENDEDORA_SYNC_TOKEN;
  if (!token || req.headers["x-sync-token"] !== token) return res.status(401).json({ error: "não autorizado" });
  const leads = (req.body?.leads ?? []) as LeadSync[];
  const pool = getPool();
  let inseridos = 0, atualizados = 0;
  const agora = new Date(Date.now() - 3 * 3600_000); // Brasília
  try {
    for (const l of leads) {
      const fone = (l.telefone || "").replace(/\D/g, "");
      if (!l.nome || fone.length < 10 || !(l.status in ORDEM || l.status === "RECUSADO")) continue;
      const fim = fone.slice(-8);
      const [rows]: any = await pool.execute(
        `SELECT id, status, observacao, REGEXP_REPLACE(COALESCE(telefone,''),'[^0-9]','') t FROM crm_leads WHERE origem = ? AND REGEXP_REPLACE(COALESCE(telefone,''),'[^0-9]','') LIKE ?`,
        [l.origem, `%${fim}`]
      );
      const ex = (rows as any[])[0];
      if (!ex) {
        await pool.execute(
          `INSERT INTO crm_leads (nome, telefone, cidade, status, observacao, origem, vendedor, mes, ano, dataEntrega) VALUES (?,?,?,?,?,?,?, ?, ?, ?)`,
          [l.nome.toUpperCase(), l.telefone, l.cidade ?? null, l.status, mesclarObs(null, l.bloco), l.origem,
           String(l.vendedor || "FERNANDA").toUpperCase(),
           agora.getUTCMonth() + 1, agora.getUTCFullYear(), l.data ?? agora.toISOString().slice(0, 10)]
        );
        inseridos++;
        continue;
      }
      let novo = ex.status as string;
      if (!TRAVADOS.has(ex.status)) {
        if (l.status === "RECUSADO" || (ORDEM[l.status] ?? -1) > (ORDEM[ex.status] ?? -1)) novo = l.status;
        // "Parou de responder" <-> "Em contato": o cliente some (vira PAROU) e, se voltar a falar, volta para EM CONTATO
        else if (l.status === "PAROU DE RESPONDER" && ex.status === "EM CONTATO") novo = l.status;
        else if (l.status === "EM CONTATO" && ex.status === "PAROU DE RESPONDER") novo = l.status;
        // número errado volta para SEM CONTATO (reciclagem: buscar número novo de tempos em tempos)
        if (l.numeroErrado) novo = "SEM CONTATO";
      }
      const obs = mesclarObs(ex.observacao, l.bloco);
      if (novo !== ex.status || obs !== (ex.observacao ?? "")) {
        await pool.execute(`UPDATE crm_leads SET status = ?, observacao = ? WHERE id = ?`, [novo, obs, ex.id]);
        atualizados++;
      }
    }
    res.json({ success: true, recebidos: leads.length, inseridos, atualizados });
  } catch (err) {
    console.error("[vendedora/crm-sync]", err);
    res.status(500).json({ error: String(err) });
  }
});

// Leitura para o relatório semanal das vendedoras: status atual no CRM (o que a Fernanda/Nayara marcaram também conta)
router.post("/vendedora/crm-status", async (req, res) => {
  const token = process.env.VENDEDORA_SYNC_TOKEN;
  if (!token || req.headers["x-sync-token"] !== token) return res.status(401).json({ error: "não autorizado" });
  const origens = (req.body?.origens ?? []) as string[];
  if (!origens.length) return res.json({ leads: [] });
  const [rows]: any = await getPool().execute(
    `SELECT nome, origem, status, REGEXP_REPLACE(COALESCE(telefone,''),'[^0-9]','') fone FROM crm_leads WHERE origem IN (${origens.map(() => "?").join(",")})`,
    origens
  );
  res.json({ leads: rows });
});

export default router;
