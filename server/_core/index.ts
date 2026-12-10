import "dotenv/config";
import express from "express";
import path from "path";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { exportRouter } from "../exportRouter";
import uploadRouter from "../uploadRouter";
import vendedoraCrmRouter from "../vendedoraCrmRouter";
import emailMarketingRouter from "../emailMarketingRouter";
import emailAutomacaoRouter from "../emailAutomacaoRouter";
import inadimplentesEnriquecerRouter from "../inadimplentesEnriquecerRouter";
import { magBoletosExpressRouter } from "../magBoletosRouter";
import { magComissoesPendentesExpressRouter } from "../magComissoesPendentesRouter";
import { ensureVarreduraComissoesTable } from "../varreduraComissoesDb";
import { garantirAdminPadrao } from "../configuracoesDb";
import { verificarEDisparar } from "../emailAutomacao";
import { getDb } from "../db";
import { executarDisparoCampanha } from "../whatsappRouter";
import { whatsappCampanhas } from "../../drizzle/schema";
import { sql, and, lte, eq as eqORM } from "drizzle-orm";
import { ensureTimerTable } from "../timerDb";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  // Garantir admin padrão no banco (se DATABASE_URL configurado)
  await garantirAdminPadrao().catch(err => {
    console.warn("[Boot] Não foi possível garantir admin padrão:", err?.message || err);
  });

  await ensureTimerTable().catch(err => {
    console.warn("[Boot] timer_ativo:", err?.message || err);
  });

  await ensureVarreduraComissoesTable().catch(err => {
    console.warn("[Boot] varredura_comissoes_pendentes:", err?.message || err);
  });

  // Migrações seguras (idempotentes)
  const db = await getDb();
  if (db) {
    const migrations = [
      sql`ALTER TABLE relatorios_executivos ADD COLUMN imap DECIMAL(5,2)`,
      sql`ALTER TABLE inadimplentes ADD COLUMN boleto_pdf MEDIUMTEXT`,
      sql`ALTER TABLE inadimplentes ADD COLUMN boleto_nome VARCHAR(255)`,
      sql`ALTER TABLE inadimplentes MODIFY COLUMN boleto_pdf MEDIUMTEXT`,
      sql`ALTER TABLE tarefa_ocorrencias MODIFY COLUMN status ENUM('PENDENTE','CONCLUIDA','ATRASADA','CANCELADA') NOT NULL DEFAULT 'PENDENTE'`,
      sql`ALTER TABLE tarefa_ocorrencias ADD UNIQUE INDEX uq_tarefa_ocorrencia (tarefaId, appUserId, data)`,
      sql`ALTER TABLE whatsapp_campanhas ADD COLUMN limiteDiario INT NOT NULL DEFAULT 0`,
      sql`ALTER TABLE whatsapp_campanhas ADD COLUMN enviadosHoje INT NOT NULL DEFAULT 0`,
      sql`ALTER TABLE whatsapp_campanhas ADD COLUMN dataUltimoEnvio TIMESTAMP NULL`,
      sql`CREATE TABLE IF NOT EXISTS timer_ativo (
        appUserId INT NOT NULL PRIMARY KEY,
        tarefaId INT NOT NULL,
        startedAt DATETIME NULL,
        segundosAcumulados INT NOT NULL DEFAULT 0,
        duracaoMin INT NULL,
        updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )`,
    ];
    for (const m of migrations) {
      try {
        await db.execute(m);
      } catch (e: any) {
        if (e?.errno !== 1060 && !e?.message?.includes("Duplicate column")) {
          console.warn("[Boot] Migração:", e?.message);
        }
      }
    }
  }

  const app = express();
  const server = createServer(app);

  // ─── RATE LIMITING (in-memory, simples) ─────────────────────────────────
  // Protege contra brute-force em login/recuperação e DoS em rotas públicas.
  // Sem dependência nova — implementação leve e suficiente para escala atual.
  const rateLimitStore = new Map<string, { count: number; resetAt: number }>();
  function rateLimitCheck(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const entry = rateLimitStore.get(key);
    if (!entry || entry.resetAt < now) {
      rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= max) return false;
    entry.count++;
    return true;
  }
  // Limpa entries expirados a cada 10 min
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of rateLimitStore.entries()) {
      if (v.resetAt < now) rateLimitStore.delete(k);
    }
  }, 10 * 60 * 1000);

  // Middleware: 100 req/min por IP em rotas API gerais
  app.use("/api", (req, res, next) => {
    const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
            || req.socket.remoteAddress
            || "unknown";
    if (!rateLimitCheck(`api:${ip}`, 200, 60_000)) {
      return res.status(429).json({ error: "Muitas requisições. Aguarde um minuto." });
    }
    next();
  });

  // Middleware extra: 5 tentativas por 15min em login/recuperação de senha
  app.use("/api/trpc/usuarios.login", (req, res, next) => {
    const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
            || req.socket.remoteAddress
            || "unknown";
    if (!rateLimitCheck(`login:${ip}`, 5, 15 * 60_000)) {
      return res.status(429).json({ error: "Muitas tentativas de login. Aguarde 15 minutos." });
    }
    next();
  });

  // Body parser com limite alto para uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Servir uploads locais (fallback quando S3 não configurado)
  app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));

  // Rotas REST
  app.use(exportRouter);
  app.use("/api", uploadRouter);
  app.use("/api", emailMarketingRouter);
  app.use("/api", emailAutomacaoRouter);
  app.use("/api", inadimplentesEnriquecerRouter);
  app.use("/api", magBoletosExpressRouter);
  app.use("/api", magComissoesPendentesExpressRouter);
  app.use("/api", vendedoraCrmRouter);

  // Endpoint temporário: cruza lista de servidores com base de clientes
  app.post("/api/cruzar-servidores", async (req: any, res: any) => {
    try {
      const { servidores } = req.body as { servidores: { nome: string; cpfMeio: string }[] };
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const [rows]: any = await conn.execute(
        `SELECT c.nome, c.cpf, c.telefone, c.email, c.cidade, c.estado, c.vendedor
         FROM clientes c`
      );
      await conn.end();

      // Índice dos servidores pelo miolo do CPF → lista de servidores com aquele miolo
      const idxCpf = new Map<string, string[]>();
      for (const s of servidores) {
        if (s.cpfMeio && s.cpfMeio.length === 6) {
          if (!idxCpf.has(s.cpfMeio)) idxCpf.set(s.cpfMeio, []);
          idxCpf.get(s.cpfMeio)!.push(s.nome);
        }
      }

      function palavras(nome: string) {
        return new Set(nome.toUpperCase().replace(/\s+/g,' ').trim().split(' ').filter(p => p.length > 2));
      }
      function nomesCompatíveis(a: string, b: string): boolean {
        const pa = palavras(a), pb = palavras(b);
        let comuns = 0;
        for (const p of pa) if (pb.has(p)) comuns++;
        return comuns >= 2;
      }

      const encontrados: any[] = [];
      for (const cliente of rows) {
        const cpfCliente = (cliente.cpf || '').replace(/\D/g, '');
        if (cpfCliente.length < 9) continue;
        const meioCpf = cpfCliente.slice(3, 9);

        const candidatos = idxCpf.get(meioCpf) || [];
        const nomeServidor = candidatos.find(n => nomesCompatíveis(n, cliente.nome || ''));
        if (nomeServidor) {
          encontrados.push({
            nomeCliente: cliente.nome,
            nomeServidor,
            cpf: cliente.cpf,
            telefone: cliente.telefone,
            email: cliente.email,
            cidade: cliente.cidade,
            estado: cliente.estado,
            vendedor: cliente.vendedor || null,
          });
        }
      }

      res.json({ total: encontrados.length, clientes: encontrados });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: atualiza origemId de clientes por CPF
  app.post("/api/atualizar-origem-clientes", async (req: any, res: any) => {
    try {
      const { cpfs, origemNome } = req.body as { cpfs: string[]; origemNome: string };
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);

      // Busca ou cria a origem
      const [origens]: any = await conn.execute(
        `SELECT id FROM origens_cliente WHERE nome = ? LIMIT 1`, [origemNome]
      );
      let origemId: number;
      if (origens.length > 0) {
        origemId = origens[0].id;
      } else {
        const [ins]: any = await conn.execute(
          `INSERT INTO origens_cliente (nome, cor, ativo) VALUES (?, '#1E3A6E', 1)`, [origemNome]
        );
        origemId = ins.insertId;
      }

      // Atualiza em lotes de 100
      let total = 0;
      for (let i = 0; i < cpfs.length; i += 100) {
        const lote = cpfs.slice(i, i + 100);
        const placeholders = lote.map(() => '?').join(',');
        const cpfsLimpos = lote.map((c: string) => c.replace(/\D/g,''));
        const [r]: any = await conn.execute(
          `UPDATE clientes SET origemId = ? WHERE REGEXP_REPLACE(cpf, '[^0-9]', '') IN (${placeholders})`,
          [origemId, ...cpfsLimpos]
        );
        total += r.affectedRows;
      }

      await conn.end();
      res.json({ ok: true, origemId, origemNome, atualizados: total });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: limpa origemId de clientes por CPF
  app.post("/api/limpar-origem-clientes", async (req: any, res: any) => {
    try {
      const { cpfs } = req.body as { cpfs: string[] };
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const cpfsLimpos = cpfs.map((c: string) => c.replace(/\D/g,''));
      const placeholders = cpfsLimpos.map(() => '?').join(',');
      const [r]: any = await conn.execute(
        `UPDATE clientes SET origemId = NULL WHERE REGEXP_REPLACE(cpf, '[^0-9]', '') IN (${placeholders})`,
        cpfsLimpos
      );
      await conn.end();
      res.json({ ok: true, atualizados: r.affectedRows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: consulta origem dos clientes por CPF
  app.post("/api/consultar-origem-clientes", async (req: any, res: any) => {
    try {
      const { cpfs } = req.body as { cpfs: string[] };
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const placeholders = cpfs.map(() => '?').join(',');
      const cpfsLimpos = cpfs.map((c: string) => c.replace(/\D/g,''));
      const [rows]: any = await conn.execute(
        `SELECT c.nome, c.cpf, c.origemId, o.nome as origemNome
         FROM clientes c
         LEFT JOIN origens_cliente o ON o.id = c.origemId
         WHERE REGEXP_REPLACE(c.cpf, '[^0-9]', '') IN (${placeholders})`,
        cpfsLimpos
      );
      await conn.end();
      res.json({ clientes: rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: dados de campanha email marketing
  app.get("/api/temp-email-campanha", async (req: any, res: any) => {
    try {
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const [campanhas]: any = await conn.execute(
        `SELECT c.id, c.nome, c.status, c.totalEnviados, c.createdAt, c.listaId,
                (SELECT COUNT(*) FROM email_envios e WHERE e.campanhaId = c.id AND e.aberturas > 0) as abriram
         FROM email_campanhas c WHERE c.nome LIKE '%médico%' OR c.nome LIKE '%medico%' ORDER BY c.createdAt DESC LIMIT 10`
      );
      // Pega o template da primeira campanha médico
      const [templates]: any = await conn.execute(
        `SELECT t.id, t.nome, t.assunto, t.corpo FROM email_templates t
         WHERE t.id = (SELECT templateId FROM email_campanhas WHERE nome LIKE '%médico%' LIMIT 1) LIMIT 1`
      );
      // Lista 240004 = "Re-campanha médico — Visualizaram"
      const listaId = 240004;
      const [listaRows]: any = await conn.execute(`SELECT id, nome FROM email_listas WHERE id = ?`, [listaId]);
      const listaInfo = listaRows[0] || null;
      // Busca contatos com total de aberturas somado de todas as campanhas médico
      const [contatosRows]: any = await conn.execute(
        `SELECT ec.id, ec.nome, ec.email,
                COALESCE(SUM(ee.aberturas), 0) as totalAberturas
         FROM email_contatos ec
         LEFT JOIN email_envios ee ON ee.contatoEmail = ec.email
           AND ee.campanhaId IN (
             SELECT id FROM email_campanhas
             WHERE nome LIKE '%médico%' OR nome LIKE '%medico%'
           )
         WHERE ec.listaId = ?
         GROUP BY ec.id, ec.nome, ec.email
         ORDER BY totalAberturas DESC, ec.nome ASC`, [listaId]
      );
      const contatos = contatosRows;
      await conn.end();
      res.json({ campanhas, template: templates[0] || null, lista: listaInfo, contatos, totalContatos: contatos.length });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: diagnóstico tarefas
  app.get("/api/temp-tarefas-diag", async (req: any, res: any) => {
    try {
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const [users]: any = await conn.execute(`SELECT id, nome, email FROM app_users ORDER BY id`);
      const hoje = new Date().toISOString().split('T')[0];
      const [hoje_tasks]: any = await conn.execute(
        `SELECT t.id, t.appUserId, t.titulo, t.status, t.dataAgendada, t.recorrente FROM tarefas t WHERE DATE(t.dataAgendada) = ? ORDER BY t.appUserId, t.id`, [hoje]
      );
      const [total_tasks]: any = await conn.execute(`SELECT appUserId, COUNT(*) as total FROM tarefas GROUP BY appUserId`);
      await conn.end();
      res.json({ hoje, users, hoje_tasks, total_tasks });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: adicionar email à lista das re-campanhas médico
  app.post("/api/temp-add-email-medico", async (req: any, res: any) => {
    try {
      const { nome, email } = req.body;
      if (!email) return res.status(400).json({ error: "email obrigatorio" });
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      // Pega listaId da primeira re-campanha médico
      const [rows]: any = await conn.execute(
        `SELECT listaId FROM email_campanhas WHERE (nome LIKE '%Re-campanha%' OR nome LIKE '%re-campanha%') AND (nome LIKE '%médico%' OR nome LIKE '%medico%') ORDER BY createdAt DESC LIMIT 1`
      );
      if (!rows.length || !rows[0].listaId) { await conn.end(); return res.status(404).json({ error: "Lista nao encontrada" }); }
      const listaId = rows[0].listaId;
      // Verifica se já existe
      const [existe]: any = await conn.execute(`SELECT id FROM email_contatos WHERE listaId = ? AND email = ?`, [listaId, email]);
      if (existe.length > 0) { await conn.end(); return res.json({ ok: true, msg: "Email ja existe na lista", id: existe[0].id }); }
      const [ins]: any = await conn.execute(
        `INSERT INTO email_contatos (listaId, nome, email, createdAt) VALUES (?, ?, ?, NOW())`,
        [listaId, nome || email, email]
      );
      await conn.end();
      res.json({ ok: true, id: ins.insertId, nome: nome || email, email });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Endpoint temporário: clientes sem origem
  app.get("/api/clientes-sem-origem", async (req: any, res: any) => {
    try {
      const mysql = await import("mysql2/promise");
      const conn = await (mysql as any).default.createConnection(process.env.DATABASE_URL!);
      const [rows]: any = await conn.execute(
        `SELECT c.nome, c.cpf, c.telefone, c.email, c.cidade, c.estado, c.vendedor
         FROM clientes c WHERE c.origemId IS NULL ORDER BY c.nome`
      );
      await conn.end();
      res.json({ total: rows.length, clientes: rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Página pública de boas-vindas com player de vídeo
  app.get("/boas-vindas", (_req, res) => {
    const VIDEO_URL = "https://github.com/asbarcellos31-art/barcellos-gestao/releases/download/v-assets-1/boas-vindas-barcellos.mp4";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bem-vindo(a) à Barcellos Seguros</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #0f1e3d; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: Arial, sans-serif; padding: 24px; }
    .logo { color: #fff; font-size: 22px; font-weight: 700; letter-spacing: 1px; margin-bottom: 8px; text-align: center; }
    .tagline { color: #a8c4e8; font-size: 13px; margin-bottom: 32px; text-align: center; }
    .video-wrap { width: 100%; max-width: 420px; border-radius: 16px; overflow: hidden; box-shadow: 0 8px 40px rgba(0,0,0,0.5); background: #000; }
    video { width: 100%; display: block; }
    .footer { color: #4a6fa5; font-size: 12px; margin-top: 24px; text-align: center; }
  </style>
</head>
<body>
  <div class="logo">Barcellos Seguros</div>
  <div class="tagline">Proteção com quem você pode confiar</div>
  <div class="video-wrap">
    <video controls autoplay playsinline preload="auto">
      <source src="${VIDEO_URL}" type="video/mp4">
    </video>
  </div>
  <div class="footer">© Barcellos Seguros — Florianópolis, SC</div>
</body>
</html>`);
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      allowMethodOverride: true,
    })
  );

  // Frontend (Vite em dev, estático em prod)
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Porta ${preferredPort} ocupada, usando porta ${port}`);
  }

  server.listen(port, () => {
    console.log(`✅ Servidor rodando em http://localhost:${port}/`);
  });

  // Cron de automação de e-mails (verifica a cada minuto)
  setInterval(() => {
    verificarEDisparar().catch(console.error);
  }, 60 * 1000);
  setTimeout(() => verificarEDisparar().catch(console.error), 5000);

  // Cron de campanhas WhatsApp agendadas (verifica a cada minuto)
  const verificarCampanhasAgendadas = async () => {
    const db = await getDb();
    if (!db) return;
    const campanhas = await db.select().from(whatsappCampanhas).where(
      and(eqORM(whatsappCampanhas.status, "AGENDADA"), lte(whatsappCampanhas.dataAgendada, new Date()))
    );
    for (const c of campanhas) {
      console.log(`[WA] Retomando campanha agendada: "${c.nome}" (id=${c.id})`);
      executarDisparoCampanha(c.id).catch(e => console.error(`[WA] Erro ao retomar campanha ${c.id}:`, e));
    }
  };
  setInterval(() => verificarCampanhasAgendadas().catch(console.error), 60 * 1000);
  setTimeout(() => verificarCampanhasAgendadas().catch(console.error), 10000);
}

startServer().catch(err => {
  console.error("❌ Falha ao iniciar servidor:", err);
  process.exit(1);
});
