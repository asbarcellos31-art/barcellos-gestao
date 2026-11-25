#!/usr/bin/env node
/**
 * Barcellos Seguros — Coleta de Boletos MAG (Clientes INVISTO)
 *
 * NÃO mexe no Chrome do usuário.
 * Abre um browser próprio com sessão persistente em ~/.mag-boletos-session.
 * Usuário faz login UMA VEZ nesse browser separado — sessão fica salva.
 */

const { chromium } = require("playwright");
const path  = require("path");
const fs    = require("fs");
const os    = require("os");

// ── Configurações ─────────────────────────────────────────────────────────────
// Passa a data de vencimento como argumento: node mag-coleta-boletos.js 05/07/2026
const VENCIMENTO_DATA = process.argv.slice(2).find(a => /^\d{2}\/\d{2}\/\d{4}$/.test(a)) || "05/07/2026";
const [VENCIMENTO_DIA, VENCIMENTO_MES, VENCIMENTO_ANO] = VENCIMENTO_DATA.split('/');
const MAG_CLIENTES_URL = "https://plataformadosprodutores.mag.com.br/s/clientes?status=nativo&orderBy=Cliente_desde__c&typeOrder=DESC&tipoCliente=VI";
const DESKTOP      = path.join(os.homedir(), "Desktop");
const BOLETOS_DIR  = path.join(DESKTOP, "Boletos-INVISTO");
const SESSION_DIR  = path.join(os.homedir(), ".mag-boletos-session");
const SS_DIR       = path.join(DESKTOP, "mag-screenshots");
const LISTA_DOC       = path.join(BOLETOS_DIR, "lista-boletos.doc");
const RESULTADOS_JSON = path.join(BOLETOS_DIR, "resultados.json");
const ARQUIVO_XLSX    = path.join(DESKTOP, "clientes-invisto.xlsx");

for (const d of [BOLETOS_DIR, SESSION_DIR, SS_DIR]) {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

let page, context;
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function ss(nome) {
  try { await page.screenshot({ path: path.join(SS_DIR, `${Date.now()}-${nome}.png`) }); } catch {}
}

async function aguardar(sels, timeout = 12000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    for (const s of sels) {
      try {
        const el = await page.$(s);
        if (el && await el.isVisible().catch(() => false)) return el;
      } catch {}
    }
    await sleep(400);
  }
  return null;
}

async function fecharAbasExtras() {
  try {
    for (const p of context.pages()) {
      if (p !== page) await p.close().catch(() => {});
    }
  } catch {}
}

async function garantirPagina() {
  try { await page.evaluate(() => true); return; } catch {}
  const pages = context.pages();
  page = pages.length > 0 ? pages[pages.length - 1] : await context.newPage();
}

// Navega para URL protegida — aguarda re-login se sessão expirar
async function navegar(url) {
  await garantirPagina();
  try { await page.goto(url, { waitUntil: "commit", timeout: 30000 }); } catch {}
  await sleep(4000);

  if (page.url().includes("identidade.mag.com.br")) {
    console.log("  ⚠ Sessão expirada — faça login no browser e feche o banner.");
    while (page.url().includes("identidade.mag.com.br")) await sleep(2000);
    await sleep(3000);
    // Depois do login a MAG cai na home: volta para a página pedida
    try { await page.goto(url, { waitUntil: "commit", timeout: 30000 }); } catch {}
    await sleep(4000);
  }
}

// Aguarda login do usuário na página protegida
async function aguardarLogin() {
  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║  FAÇA LOGIN NA JANELA DO BROWSER                        ║");
  console.log("║  Acesse: plataformadosprodutores.mag.com.br              ║");
  console.log("║  Após login, feche qualquer popup/banner.                ║");
  console.log("║  O script assumirá automaticamente em seguida.           ║");
  console.log("╚══════════════════════════════════════════════════════════╝\n");

  while (true) {
    const url = page.url();
    if (url.includes("plataformadosprodutores") &&
        !url.includes("identidade.mag.com.br") &&
        !url.includes("login")) {
      const ok = await page.evaluate(() =>
        (document.body?.innerText || "").length > 200
      ).catch(() => false);
      if (ok) break;
    }
    await sleep(1500);
  }

  console.log("✓ Login detectado! Aguardando 5s para fechar banner...\n");
  await sleep(5000);
  console.log("✓ Assumindo controle!\n");
}

function gerarDoc(dados) {
  const linhas = dados.map(d => `
    <tr>
      <td style="padding:6px 10px;border:1px solid #ccc;">${d.nome}</td>
      <td style="padding:6px 10px;border:1px solid #ccc;font-family:monospace;">${d.cpf}</td>
      <td style="padding:6px 10px;border:1px solid #ccc;font-family:monospace;font-size:9pt;">${d.codigoBarras || "—"}</td>
      <td style="padding:6px 10px;border:1px solid #ccc;${d.status==='INATIVO'?'color:#b36000;font-weight:bold;':''}">${d.status}</td>
    </tr>`).join("");
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="UTF-8"><title>Boletos INVISTO</title>
<style>body{font-family:Calibri,Arial;font-size:11pt}h1{color:#1e3a5f}table{border-collapse:collapse;width:100%}th{background:#1e3a5f;color:white;padding:8px 10px;border:1px solid #ccc;text-align:left}</style>
</head><body>
<h1>Boletos INVISTO — Vencimento ${VENCIMENTO_DATA}</h1>
<p>Gerado em: ${new Date().toLocaleString("pt-BR")} | Total: ${dados.length} cliente(s)</p>
<table><tr><th>Nome</th><th>CPF</th><th>Código de Barras</th><th>Situação</th></tr>${linhas}</table>
</body></html>`;
  fs.writeFileSync(LISTA_DOC, html, "utf-8");
}

// Extrai clientes da tabela atual (shadow DOM)
async function extrairClientesDaPagina() {
  return page.evaluate(() => {
    const clientes = [];
    function coleta(root) {
      const rows = root.querySelectorAll('tr, [role="row"], [role="gridrow"]');
      for (const row of rows) {
        const txt = (row.textContent || '').trim();
        const cpfMatch = txt.match(/\b(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})[-\s]?(\d{2})\b/);
        if (!cpfMatch) continue;
        const cpf = cpfMatch[1] + cpfMatch[2] + cpfMatch[3] + cpfMatch[4];
        // Nome: primeira célula de texto relevante (não CPF, não número puro)
        const cells = row.querySelectorAll('td, [role="gridcell"], th, [role="columnheader"]');
        let nome = '';
        for (const c of cells) {
          const t = (c.textContent || '').trim();
          if (t.length > 3 && !/^\d[\d.\-\/]+$/.test(t) && !t.includes(cpfMatch[0])) {
            nome = t.replace(/\s+/g, ' ').split('\n')[0].trim();
            break;
          }
        }
        if (cpf.length === 11 && nome) clientes.push({ nome, cpf });
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) coleta(el.shadowRoot);
      }
    }
    coleta(document);
    // Deduplica por CPF
    const seen = new Set();
    return clientes.filter(c => { if (seen.has(c.cpf)) return false; seen.add(c.cpf); return true; });
  }).catch(() => []);
}

async function aguardarTabelaCarregar() {
  // Espera até que haja pelo menos uma linha com CPF visível no DOM (shadow ou não)
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const temLinha = await page.evaluate(() => {
      function check(root) {
        for (const el of root.querySelectorAll('tr, [role="row"], [role="gridrow"]')) {
          const t = el.textContent || '';
          if (/\d{3}[.\s]\d{3}[.\s]\d{3}[-\s]\d{2}/.test(t)) return true;
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && check(el.shadowRoot)) return true;
        }
        return false;
      }
      return check(document);
    }).catch(() => false);
    if (temLinha) return true;
    await sleep(1500);
  }
  return false;
}

async function buscarClientesDoSistema() {
  console.log("  → Buscando lista de clientes INVISTO no sistema...");
  await navegar(MAG_CLIENTES_URL);
  await sleep(5000);
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});

  // Aguarda tabela LWC carregar
  const carregou = await aguardarTabelaCarregar();
  if (!carregou) {
    await ss("erro-tabela-clientes");
    console.log("  ⚠ Tabela de clientes não carregou, tentando continuar...");
  }

  const todos = [];
  const vistos = new Set();

  for (let pag = 1; pag <= 50; pag++) {
    await sleep(2000);
    const lote = await extrairClientesDaPagina();
    let novos = 0;
    for (const c of lote) {
      if (!vistos.has(c.cpf)) { vistos.add(c.cpf); todos.push(c); novos++; }
    }
    console.log(`  → Pág ${pag}: ${lote.length} encontrados, ${novos} novos (total: ${todos.length})`);

    // Verifica se há próxima página
    const temProxima = await page.evaluate(() => {
      function findNext(root) {
        const allBtns = [];
        function collect(r, d) {
          if (d > 12) return;
          r.querySelectorAll('button, [role="button"]').forEach(b => {
            if (b.disabled || b.hasAttribute('disabled')) return;
            const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
            const t = (b.textContent || '').trim();
            if (lbl.includes('next') || lbl.includes('próxima') || t === '>' || t === '›') allBtns.push(b);
          });
          r.querySelectorAll('*').forEach(el => { if (el.shadowRoot) collect(el.shadowRoot, d + 1); });
        }
        collect(root, 0);
        return allBtns.length > 0;
      }
      return findNext(document);
    }).catch(() => false);

    if (!temProxima || novos === 0) break;

    // Avança para próxima página
    const avancou = await page.evaluate(() => {
      function clickNext(root, depth) {
        if (depth > 12) return false;
        const btns = Array.from(root.querySelectorAll('button, [role="button"]'))
          .filter(b => !b.disabled && !b.hasAttribute('disabled'));
        for (const b of btns) {
          const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
          const t = (b.textContent || '').trim();
          if (lbl.includes('next') || lbl.includes('próxima') || t === '>' || t === '›') {
            b.click(); return true;
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && clickNext(el.shadowRoot, depth + 1)) return true;
        }
        return false;
      }
      return clickNext(document, 0);
    }).catch(() => false);

    if (!avancou) break;
    await sleep(3000);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  }

  console.log(`  → Total encontrado no sistema: ${todos.length} clientes\n`);
  return todos;
}

async function buscarClientesBanco() {
  const DB_URL = process.env.DATABASE_URL || "mysql://root:rRfPcukOyXKQVEmyTxEMIbfSLyjWLOBs@shuttle.proxy.rlwy.net:57245/railway";
  try {
    const mysql = require("mysql2/promise");
    const conn = await mysql.createConnection(DB_URL);
    const [rows] = await conn.execute(
      "SELECT nome, cpf FROM clientes WHERE origemId=2 ORDER BY nome"
    );
    await conn.destroy();
    return rows
      .map(r => ({ nome: String(r.nome).trim(), cpf: String(r.cpf).replace(/\D/g, "") }))
      .filter(r => r.cpf.length >= 11);
  } catch (e) {
    console.error(`  ⚠ Erro ao consultar banco: ${e.message}`);
    return [];
  }
}

function filtrarRetry(todos) {
  const retryFile = path.join(__dirname, "retry.txt");
  if (fs.existsSync(retryFile)) {
    const cpfsRetry = fs.readFileSync(retryFile, "utf-8")
      .split("\n").map(l => l.trim().replace(/\D/g, "")).filter(c => c.length >= 11);
    if (cpfsRetry.length > 0) {
      console.log(`⚠ Modo retry: ${cpfsRetry.length} CPF(s) específico(s)\n`);
      return todos.filter(c => cpfsRetry.includes(c.cpf));
    }
  }
  return todos;
}

// ── Processamento de cada cliente ─────────────────────────────────────────────
// Cache de URLs diretas por CPF (evita busca que pode retornar cliente errado)
const CLIENT_URLS_FILE = path.join(__dirname, "client-urls.json");
const CLIENT_URLS = fs.existsSync(CLIENT_URLS_FILE)
  ? JSON.parse(fs.readFileSync(CLIENT_URLS_FILE, "utf-8"))
  : {};

async function processarCliente(nome, cpf) {
  const cpfFmt = cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  console.log(`  CPF: ${cpfFmt}`);

  // Verifica se há URL direta salva para este CPF
  if (CLIENT_URLS[cpf]) {
    console.log(`  → URL direta (cache): ${CLIENT_URLS[cpf]}`);
    await navegar(CLIENT_URLS[cpf]);
    await sleep(6000);
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  } else {
    // Busca por CPF com verificação — tenta até 3 vezes se abrir cliente errado
    let clienteCorreto = false;
    for (let tentativa = 1; tentativa <= 3 && !clienteCorreto; tentativa++) {
      // 1. Meus Clientes
      await navegar(MAG_CLIENTES_URL);
      await ss(`1-clientes-${cpf}`);

      if (!page.url().includes("clientes")) {
        return { sucesso: false, erro: "Não chegou à página de clientes" };
      }

      // 2. Busca por CPF — espera campo, digita, aguarda resultado carregar
      const campo = await aguardar([
        'input[placeholder*="clientes" i]',
        'input[placeholder*="buscar" i]',
        'input[placeholder*="pesquisar" i]',
        'input[type="search"]',
        'lightning-input input',
        'c-search input',
      ], 15000);

      if (!campo) {
        await ss(`erro-campo-${cpf}`);
        return { sucesso: false, erro: "Campo busca não encontrado" };
      }

      await campo.click({ clickCount: 3 });
      await campo.fill("");
      await sleep(500);
      await campo.fill(cpf);
      await sleep(800);
      await page.keyboard.press("Enter");
      await sleep(6000); // espera mais para resultado carregar
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      await ss(`2-resultado-${cpf}`);

      // 3. Procura linha que tenha OBRIGATORIAMENTE o CPF no texto
      let linha = await page.$(`tr:has-text("${cpfFmt}"), [role="row"]:has-text("${cpfFmt}")`).catch(() => null)
               || await page.$(`tr:has-text("${cpf}"), [role="row"]:has-text("${cpf}")`).catch(() => null);

      if (!linha) {
        // Busca recursiva em shadow DOM
        linha = await page.evaluate(({ cpfFmt, cpf }) => {
          function findRow(root) {
            for (const el of root.querySelectorAll('tr, [role="row"]')) {
              const t = el.textContent || '';
              if (t.includes(cpfFmt) || t.includes(cpf)) return true;
            }
            for (const el of root.querySelectorAll('*')) {
              if (el.shadowRoot && findRow(el.shadowRoot)) return true;
            }
            return false;
          }
          return findRow(document);
        }, { cpfFmt, cpf }).catch(() => false) ? await page.$(`tr:has-text("${cpfFmt}"), [role="row"]:has-text("${cpfFmt}")`).catch(() => null) : null;
      }

      if (!linha) {
        console.log(`  → Tentativa ${tentativa}: linha com CPF não encontrada nos resultados.`);
        await ss(`erro-nao-encontrado-t${tentativa}-${cpf}`);
        if (tentativa === 3) return { sucesso: false, erro: "Cliente não encontrado após 3 tentativas" };
        await sleep(3000);
        continue;
      }

      console.log(`  → Abrindo ficha (tentativa ${tentativa})...`);
      const cells = await linha.$$("td, [role='gridcell']");
      const ultima = cells[cells.length - 1];
      if (ultima) {
        const btn = await ultima.$("button, a, [role='button']").catch(() => null);
        await (btn || ultima).click().catch(() => {});
      } else {
        await linha.click().catch(() => {});
      }

      await sleep(8000);

      // Se abriu nova aba, troca para ela
      const abasAtivas = context.pages();
      if (abasAtivas.length > 1) {
        const nova = abasAtivas.find(p => p !== page && !p.url().endsWith(".pdf"));
        if (nova) {
          await nova.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
          page = nova;
          await sleep(3000);
        }
      }

      // Verifica se a página aberta tem o CPF correto
      const textoPage = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
      if (textoPage.includes(cpfFmt) || textoPage.includes(cpf)) {
        console.log(`  → CPF verificado na página.`);
        clienteCorreto = true;
        // Salva URL para uso futuro
        const urlAtual = page.url();
        if (urlAtual.includes("clientes/detalhe") || urlAtual.includes("clientes-detalhe")) {
          CLIENT_URLS[cpf] = urlAtual.split('&tab=')[0];
          fs.writeFileSync(CLIENT_URLS_FILE, JSON.stringify(CLIENT_URLS, null, 2));
        }
      } else {
        console.log(`  → Tentativa ${tentativa}: página aberta não tem o CPF ${cpfFmt} — cliente errado! Retentando...`);
        await ss(`cliente-errado-t${tentativa}-${cpf}`);
      }
    }

    if (!clienteCorreto) {
      return { sucesso: false, erro: "Abriu cliente errado em todas as tentativas" };
    }
  }

  await ss(`3-ficha-${cpf}`);
  const urlFicha = page.url();
  console.log(`  → URL: ${urlFicha}`);

  // 4. Aba Arrecadação — scrollIntoView + getBoundingClientRect + page.mouse.click() real
  //    LWC tabs precisam de mouse event real. scrollIntoView garante y positivo no viewport.
  console.log("  → Procurando aba Arrecadação...");
  let abaClicada = false;
  const t0 = Date.now();

  while (!abaClicada && Date.now() - t0 < 35000) {
    await page.evaluate(() => window.scrollBy(0, 200)).catch(() => {});
    await sleep(500);

    const rect = await page.evaluate(() => {
      function findTab(root) {
        for (const el of root.querySelectorAll('*')) {
          const t = (el.textContent || '').trim();
          if ((t === 'Arrecadação' || t === 'Arrecadacao') &&
              ['A','BUTTON','LI','SPAN','DIV'].includes(el.tagName)) {
            // scrollIntoView antes de getBoundingClientRect para garantir y positivo
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && r.y > 0) return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
          if (el.shadowRoot) { const r = findTab(el.shadowRoot); if (r) return r; }
        }
        return null;
      }
      return findTab(document);
    }).catch(() => null);

    if (rect) {
      await page.mouse.click(rect.x, rect.y);
      abaClicada = true;
      console.log(`  → Arrecadação clicada em (${Math.round(rect.x)}, ${Math.round(rect.y)})!`);
    }
  }

  if (!abaClicada) {
    await ss(`erro-aba-${cpf}`);
    return { sucesso: false, erro: "Aba Arrecadação não encontrada" };
  }

  await sleep(6000);

  // 5. Procurar linha com a data de vencimento e clicar no ">" da linha
  //    Os boletos usam <button> com onclick (não <a href>) — busca por texto da linha
  //    As células mostram a data completa DD/MM/YYYY (ex: 05/07/2026)
  const alvoTexto = VENCIMENTO_DATA; // "05/07/2026"
  console.log(`  → Boleto ${VENCIMENTO_DATA}...`);
  await sleep(4000);

  // Encontra a LINHA com a data e clica no ">" da extrema direita da linha
  async function encontrarEClicar(skip = 0) {
    // Tentativa 1: Playwright locator — encontra a linha, pega bounding box, clica far-right
    for (const sel of ['[role="row"]', 'tr']) {
      try {
        const rows = page.locator(sel).filter({ hasText: alvoTexto });
        const cnt = await rows.count().catch(() => 0);
        if (cnt > skip) {
          const row = rows.nth(skip);
          await row.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
          const box = await row.boundingBox().catch(() => null);
          if (box) {
            // ">" fica na coluna mais à direita — clica a 30px da borda direita da linha
            const cx = box.x + box.width - 30;
            const cy = box.y + box.height / 2;
            console.log(`  → Linha (${sel}) em y=${Math.round(cy)}, clicando far-right (${Math.round(cx)}, ${Math.round(cy)})...`);
            await page.mouse.click(cx, cy);
            return true;
          }
        }
      } catch {}
    }

    // Tentativa 2: page.evaluate — varre DOM recursivo buscando a LINHA (tr/row)
    //   Encontra a linha com o texto, scrolla ela, clica no far-right
    const coords = await page.evaluate(({ alvo, skip }) => {
      const hits = [];
      function collectRows(root) {
        for (const el of root.querySelectorAll('tr, [role="row"], [role="gridrow"]')) {
          if ((el.textContent || '').includes(alvo)) {
            const r = el.getBoundingClientRect();
            if (r.height > 0) hits.push(el);
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) collectRows(el.shadowRoot);
        }
      }
      collectRows(document);
      const target = hits[skip] || hits[0];
      if (!target) return null;
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = target.getBoundingClientRect();
      return { x: r.x + r.width - 30, y: r.y + r.height/2, m: 'far-right' };
    }, { alvo: alvoTexto, skip }).catch(() => null);

    if (coords) {
      console.log(`  → Linha encontrada via evaluate (${Math.round(coords.x)}, ${Math.round(coords.y)}) [${coords.m}], clicando...`);
      await page.mouse.click(coords.x, coords.y);
      return true;
    }

    // Tentativa 3: TreeWalker — encontra qualquer nó de texto com a data, sobe para row-container
    //   Funciona para layouts não-padrão (div-grid, estrutura antiga do Salesforce)
    const walkerResult = await page.evaluate((alvo) => {
      const hits = [];
      function walkTree(root, depth) {
        if (depth > 10) return;
        try {
          const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
          let node;
          while ((node = tw.nextNode())) {
            if ((node.textContent || '').includes(alvo)) {
              let el = node.parentElement;
              for (let i = 0; i < 8 && el && el.tagName !== 'BODY'; i++, el = el.parentElement) {
                const tag = el.tagName;
                const role = el.getAttribute('role') || '';
                const isRow = tag === 'TR' || tag === 'LI' || role === 'row' || role === 'gridrow';
                const r = el.getBoundingClientRect();
                if ((isRow || (r.height >= 15 && r.height <= 100 && r.width >= 300))) {
                  el.scrollIntoView({ block: 'center', behavior: 'instant' });
                  const r2 = el.getBoundingClientRect();
                  hits.push({
                    tag, role,
                    x: Math.round(r2.x + r2.width - 30),
                    y: Math.round(r2.y + r2.height / 2),
                    h: Math.round(r2.height),
                    txt: (el.textContent || '').trim().slice(0, 80)
                  });
                  if (isRow) break;
                }
              }
            }
          }
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) walkTree(el.shadowRoot, depth + 1);
          }
        } catch (e) {}
      }
      walkTree(document, 0);
      return hits;
    }, alvoTexto).catch(() => []);

    if (walkerResult && walkerResult.length > 0) {
      // Pega o hit com menor altura (linha mais específica, não container pai)
      walkerResult.sort((a, b) => a.h - b.h);
      const hit = walkerResult[Math.min(skip, walkerResult.length - 1)];
      console.log(`  → Linha via TreeWalker: ${hit.tag}[role="${hit.role}"] h=${hit.h} pos=(${hit.x},${hit.y})`);
      console.log(`    Texto: "${hit.txt.slice(0, 60)}"`);
      await page.mouse.click(hit.x, hit.y);
      return true;
    }

    // Debug: nenhuma estratégia encontrou — loga o que está visível na página
    const visibleText = await page.evaluate(() =>
      (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 400)
    ).catch(() => '');
    console.log(`  → Nenhuma linha encontrada. Texto visível: "${visibleText}"`);

    return false;
  }

  // Avança para próxima página — traversal completo de shadow DOM
  async function avancarPaginacao() {
    await sleep(1000);

    // Tenta encontrar botão "próxima página" via shadow DOM completo, sem scroll prévio
    async function buscarBotaoNext() {
      return page.evaluate(() => {
        // Coleta TODOS os botões de TODO o shadow DOM recursivamente
        const allBtns = [];
        function collect(root, depth) {
          if (depth > 12) return;
          try {
            root.querySelectorAll('button, [role="button"]').forEach(btn => {
              if (btn.disabled || btn.hasAttribute('disabled')) return;
              const r = btn.getBoundingClientRect();
              if (r.width < 4 || r.height < 4) return;
              const lbl = (btn.getAttribute('aria-label') || '').toLowerCase();
              const t   = (btn.textContent || '').trim();
              allBtns.push({ y: r.y, x: r.x, cx: r.x + r.width/2, cy: r.y + r.height/2, lbl, t });
            });
            root.querySelectorAll('*').forEach(el => {
              if (el.shadowRoot) collect(el.shadowRoot, depth + 1);
            });
          } catch(e) {}
        }
        collect(document, 0);

        // Estratégia 1: aria-label explícito de "next" / "próxima"
        const byLabel = allBtns.find(b =>
          b.lbl.includes('next') || b.lbl.includes('próxima') ||
          b.lbl.includes('seguinte') || b.t === '>' || b.t === '›'
        );
        if (byLabel) return { ...byLabel, m: 'label', total: allBtns.length };

        // Estratégia 2: localizar texto "Mostrando" e pegar o botão mais à direita no mesmo container
        function findMostrando(root, depth) {
          if (depth > 12) return null;
          try {
            for (const el of root.querySelectorAll('*')) {
              const t = (el.textContent || '').trim();
              if ((t.includes('Mostrando') || t.includes('Showing') || /\d+\s*[-–]\s*\d+\s+de\s+\d+/.test(t)) && t.length < 120) {
                let c = el;
                for (let i = 0; i < 10 && c; i++, c = c.parentElement) {
                  const btns = Array.from(c.querySelectorAll('button, [role="button"]'))
                    .filter(b => !b.disabled && !b.hasAttribute('disabled'));
                  if (btns.length >= 2) {
                    // Excluir o dropdown "10 / página" — tem "/" no texto ou texto longo
                    const navBtns = btns.filter(b => {
                      const t = (b.textContent || '').trim();
                      return !t.includes('/') && t.length <= 4;
                    });
                    const pool = navBtns.length >= 1 ? navBtns : btns;
                    const rightmost = pool.reduce((prev, cur) =>
                      cur.getBoundingClientRect().x > prev.getBoundingClientRect().x ? cur : prev
                    );
                    // scroll into view ANTES de pegar coordenadas
                    rightmost.scrollIntoView({ block: 'center', behavior: 'instant' });
                    const r = rightmost.getBoundingClientRect();
                    if (r.width > 0 && r.height > 0)
                      return { cx: r.x + r.width/2, cy: r.y + r.height/2, m: 'mostrando', total: allBtns.length };
                  }
                }
              }
              if (el.shadowRoot) { const r = findMostrando(el.shadowRoot, depth + 1); if (r) return r; }
            }
          } catch(e) {}
          return null;
        }
        const byMostrando = findMostrando(document, 0);
        if (byMostrando) return byMostrando;

        // Estratégia 3: botão mais à direita no grupo mais baixo visível
        const visible = allBtns.filter(b => b.y >= 0 && b.y < window.innerHeight);
        if (visible.length === 0) return { cx: null, total: allBtns.length, m: 'none-visible' };
        visible.sort((a, b) => b.y - a.y);
        const maxY = visible[0].y;
        const bottomGroup = visible.filter(b => b.y >= maxY - 60);
        bottomGroup.sort((a, b) => b.x - a.x);
        const c = bottomGroup[0];
        return { cx: c.cx, cy: c.cy, m: 'bottom-right', total: allBtns.length };
      }).catch(() => null);
    }

    // Tentativa 1: sem scroll
    let coords = await buscarBotaoNext();
    console.log(`  → Paginação sem scroll: ${coords?.m || 'null'}, total=${coords?.total || 0}, cx=${coords?.cx}`);

    // Se não encontrou ou achou mas cy é nulo, rola levemente (1.5× viewport) e tenta de novo
    if (!coords || coords.cx == null) {
      await page.evaluate(() => window.scrollTo(0, Math.min(window.innerHeight * 1.5, document.body.scrollHeight - window.innerHeight))).catch(() => {});
      await sleep(1500);
      await ss(`paginacao-scroll-${cpf}`);
      coords = await buscarBotaoNext();
      console.log(`  → Paginação pós-scroll: ${coords?.m || 'null'}, total=${coords?.total || 0}, cx=${coords?.cx}`);
    }

    if (!coords || coords.cx == null) return false;

    console.log(`  → Next (${coords.m}) em (${Math.round(coords.cx)}, ${Math.round(coords.cy)}), total btns=${coords.total}`);
    await sleep(300);
    await page.mouse.click(coords.cx, coords.cy);
    await sleep(5000);
    return true;
  }

  // Clica linha por data; se cair em boleto com idFatura numérico (Prevista),
  // volta e clica a PRIMEIRA linha da tabela (linha "Em aberto" exibe só competência)
  async function clicarPrimeiraLinha() {
    const urlAntes = page.url();
    const coords = await page.evaluate(() => {
      function find(root) {
        for (const el of root.querySelectorAll('tr, [role="row"], [role="gridrow"]')) {
          const r = el.getBoundingClientRect();
          if (r.height > 10 && r.width > 100 && r.y > 100) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            const r2 = el.getBoundingClientRect();
            return { x: r2.x + r2.width - 30, y: r2.y + r2.height / 2 };
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) { const r = find(el.shadowRoot); if (r) return r; }
        }
        return null;
      }
      return find(document);
    }).catch(() => null);
    if (!coords) return false;
    console.log(`  → Primeira linha em (${Math.round(coords.x)}, ${Math.round(coords.y)}), clicando...`);
    await page.mouse.click(coords.x, coords.y);
    await sleep(4000);
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    return page.url() !== urlAntes;
  }

  let boletoclicado = await encontrarEClicar(0);
  if (boletoclicado) {
    await sleep(4000);
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    // Detecta idFatura numérico = boleto Prevista errado → volta e clica primeira linha
    const idFatura = new URL(page.url()).searchParams.get('idFatura') || '';
    if (/^\d+_/.test(idFatura)) {
      console.log(`  → Boleto Prevista (${idFatura.slice(0, 20)}), voltando para pegar Em aberto...`);
      await page.goBack().catch(() => {});
      await sleep(3000);
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      // Re-click aba Arrecadação para recarregar tabela
      const abaArrRe = await page.$(':text("Arrecadação")').catch(() => null);
      if (abaArrRe) {
        console.log(`  → Re-clicando aba Arrecadação...`);
        await abaArrRe.click().catch(() => {});
        await sleep(4000);
        await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      }
      await page.evaluate(() => window.scrollTo(0, 600)).catch(() => {});
      await sleep(2000);
      // Tenta clicar diretamente na linha "Em aberto" (2026-08-01_XXXXX)
      // skip=1 pula a linha Prevista que foi clicada antes, pega a próxima
      boletoclicado = await encontrarEClicar(1);
      if (!boletoclicado) {
        console.log(`  → encontrarEClicar(1) falhou, tentando clicarPrimeiraLinha...`);
        boletoclicado = await clicarPrimeiraLinha();
      }
    }
  }

  if (!boletoclicado) {
    for (let pag = 2; pag <= 10; pag++) {
      console.log(`  → Pág ${pag - 1}: não encontrado, indo pág ${pag}...`);
      await ss(`pag${pag}-${cpf}`);
      const avancou = await avancarPaginacao();
      if (!avancou) { console.log(`  → Paginação encerrada.`); break; }
      boletoclicado = await encontrarEClicar(0);
      if (boletoclicado) { console.log(`  → Boleto encontrado pág ${pag}!`); break; }
    }
  }

  if (!boletoclicado) {
    await ss(`erro-boleto-${cpf}`);
    return { sucesso: false, erro: "Boleto não encontrado", inativo: false };
  }

  // Nova aba (se detalhe abriu em nova aba)
  const abasB = context.pages();
  if (abasB.length > 1) {
    const nova = abasB.find(p => p !== page && !p.url().endsWith(".pdf"));
    if (nova) {
      await nova.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
      page = nova;
      await sleep(2000);
    }
  }

  await ss(`5-detalhe-${cpf}`);
  console.log(`  → URL detalhe: ${page.url()}`);

  // Página "Detalhes da fatura" às vezes carrega o cabeçalho mas o conteúdo (LWC)
  // não hidrata — nem "Cobranças" nem "Copiar" aparecem mesmo esperando. Detecta
  // isso cedo e força 1 reload antes de desistir, que resolve a maioria dos casos.
  const conteudoCarregou = await page.waitForSelector(
    ':text("Cobranças"), :text("Copiar"), :text("Download")',
    { timeout: 8000 }
  ).then(() => true).catch(() => false);

  if (!conteudoCarregou) {
    console.log("  ⚠ Conteúdo da fatura não carregou, recarregando página...");
    await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
    await sleep(4000);
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await ss(`5b-detalhe-reload-${cpf}`);
  }

  // Garante que está na aba "Cobranças" (onde ficam Copiar/Download)
  const abaCobrancas = await page.$(':text("Cobranças")').catch(() => null);
  if (abaCobrancas) { await abaCobrancas.click().catch(() => {}); await sleep(1500); }

  // 6. Código de barras
  let codigoBarras = "";
  // Copiar — usa :text() para penetrar shadow DOM; timeout maior para LWC lento
  let btnCopiar = null;
  try {
    await page.waitForSelector(':text("Copiar")', { timeout: 30000 });
    btnCopiar = await page.$(':text("Copiar")');
  } catch {
    btnCopiar = await aguardar(['[title="Copiar"]', '[title*="opiar"]'], 5000);
  }

  if (btnCopiar) {
    // Scroll para o botão ficar visível antes de clicar
    await btnCopiar.scrollIntoViewIfNeeded().catch(() => {});
    await sleep(500);
    await page.evaluate(() => {
      window.__cb = "";
      if (navigator.clipboard && navigator.clipboard.writeText) {
        const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = t => { window.__cb = t; return orig(t); };
      }
    }).catch(() => {});
    await btnCopiar.click().catch(() => {});
    await sleep(2000);
    codigoBarras = await page.evaluate(() => window.__cb || "").catch(() => "");
  }

  // Fallback: varre DOM + shadow DOM em busca do código de barras (44+ dígitos)
  if (!codigoBarras) {
    codigoBarras = await page.evaluate(() => {
      function buscarCodigo(root) {
        for (const el of root.querySelectorAll('p,span,div,td,input,lightning-formatted-text,c-formatted-text')) {
          const t = ((el.value || el.textContent) || '').trim().replace(/\s/g, '');
          if (t.length >= 44 && t.length <= 60 && /^\d[\d.]+$/.test(t)) return t;
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) { const r = buscarCodigo(el.shadowRoot); if (r) return r; }
        }
        return '';
      }
      return buscarCodigo(document);
    }).catch(() => '');
  }
  console.log(`  → Código: ${codigoBarras ? codigoBarras.slice(0,25)+"…" : "não capturado"}`);

  // 7. Download PDF
  const nomeLimpo = nome
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9 ]/g, "").trim().replace(/\s+/g, "_");

  // Download — usa :text() para penetrar shadow DOM
  let btnDl = null;
  try {
    await page.waitForSelector(':text("Download")', { timeout: 20000 });
    btnDl = await page.$(':text("Download")');
  } catch {
    btnDl = await aguardar(['[title="Download"]', 'a[download]', '[title*="ownload"]'], 3000);
  }

  let pdfOk = false;
  if (!btnDl) {
    await ss(`erro-download-${cpf}`);
  } else {
    console.log("  → Baixando PDF...");
    const destino = path.join(BOLETOS_DIR, `${nomeLimpo}_${String(cpf).replace(/\D/g, "").slice(0, 5)}.pdf`); // 5 primeiros dígitos = senha do PDF
    try {
      const [dl] = await Promise.all([
        page.waitForEvent("download", { timeout: 25000 }),
        btnDl.click(),
      ]);
      await dl.saveAs(destino);
      console.log(`  ✓ ${path.basename(destino)}`);
      pdfOk = true;
    } catch {
      try {
        const novaAba = await context.waitForEvent("page", { timeout: 5000 }).catch(() => null);
        if (novaAba) {
          await sleep(2000);
          const [dl] = await Promise.all([
            novaAba.waitForEvent("download", { timeout: 25000 }),
            novaAba.evaluate(() => {}),
          ]);
          await dl.saveAs(destino);
          pdfOk = true;
          console.log(`  ✓ ${path.basename(destino)}`);
          await novaAba.close().catch(() => {});
          const ps = context.pages();
          if (!ps.includes(page)) page = ps[ps.length - 1];
        }
      } catch { console.log("  ⚠ PDF não capturado"); }
    }
  }

  await fecharAbasExtras();
  await ss(`6-fim-${cpf}`);
  if (!pdfOk && !codigoBarras) {
    return { sucesso: false, codigoBarras, pdfOk, erro: "Código e PDF não capturados (detalhe do boleto não carregou)" };
  }
  return { sucesso: true, codigoBarras, pdfOk };
}

// Fecha o contexto de forma limpa para salvar cookies
async function fecharContexto() {
  try { await context?.close(); } catch {}
}
process.on("SIGTERM", async () => { await fecharContexto(); process.exit(0); });
process.on("SIGINT",  async () => { await fecharContexto(); process.exit(0); });

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log("\n╔════════════════════════════════════════════════╗");
  console.log("║  Barcellos — Coleta Boletos MAG INVISTO        ║");
  console.log(`╚════════════════════════════════════════════════╝`);
  console.log(`\n📁 PDFs:  ${BOLETOS_DIR}`);
  console.log(`📄 Lista: ${LISTA_DOC}\n`);

  // Abre browser separado (NÃO mexe no Chrome do usuário)
  context = await chromium.launchPersistentContext(SESSION_DIR, {
    headless: false,
    args: ["--start-maximized"],
    acceptDownloads: true,
    viewport: null,
    ignoreHTTPSErrors: true,
  });

  const pages = context.pages();
  page = pages.length > 0 ? pages[0] : await context.newPage();

  // Navega direto para página protegida (força SSO redirect se sessão expirou)
  try {
    await page.goto(MAG_CLIENTES_URL, { waitUntil: "commit", timeout: 30000 });
  } catch {}
  await sleep(3000);

  // Se redirecionou para login, aguarda o usuário logar
  if (page.url().includes("identidade.mag.com.br") || page.url().includes("login")) {
    await aguardarLogin();
  } else {
    console.log("✓ Sessão ativa! Iniciando em 3s (feche qualquer banner)...\n");
    await sleep(3000);
  }

  // Em modo retry, parte dos resultados anteriores (preserva resultados do run completo)
  const retryFile = path.join(__dirname, "retry.txt");
  const modoRetry = fs.existsSync(retryFile);
  let resultados = [];
  if (modoRetry && fs.existsSync(RESULTADOS_JSON)) {
    try {
      resultados = JSON.parse(fs.readFileSync(RESULTADOS_JSON, "utf-8"));
      console.log(`✓ ${resultados.length} resultados anteriores carregados\n`);
    } catch {}
  }

  // Busca lista de clientes do banco Barcellos (origem INVISTO, id=2)
  console.log("  → Buscando clientes INVISTO no banco...");
  let todosDoSistema = await buscarClientesBanco();
  if (todosDoSistema.length === 0) {
    console.error("❌ Não foi possível obter clientes INVISTO do banco.");
    process.exit(1);
  }
  console.log(`✓ ${todosDoSistema.length} clientes INVISTO encontrados no banco\n`);

  const clientes = filtrarRetry(todosDoSistema);
  console.log(`✓ ${clientes.length} cliente(s) a processar\n`);

  let ok = 0, falha = 0;

  for (let i = 0; i < clientes.length; i++) {
    const { nome, cpf } = clientes[i];
    console.log(`\n──────────────────────────────────────────────`);
    console.log(`[${i + 1}/${clientes.length}] ${nome}`);
    console.log(`──────────────────────────────────────────────`);

    let entrada;
    try {
      let res = await processarCliente(nome, cpf).catch(e => ({ sucesso: false, erro: e.message }));
      // Falhou ou veio sem PDF: tenta de novo na hora (sessão caída, botão lento etc.)
      for (let t = 2; t <= 3 && !res.inativo && !(res.sucesso && res.pdfOk); t++) {
        console.log(`  ↻ Tentativa ${t} (${res.erro || "sem PDF"})...`);
        await fecharAbasExtras().catch(() => {});
        await sleep(3000);
        res = await processarCliente(nome, cpf).catch(e => ({ sucesso: false, erro: e.message }));
      }
      entrada = {
        nome, cpf,
        codigoBarras: res.codigoBarras || "",
        status: res.sucesso
          ? (res.pdfOk ? "✓ PDF + código" : "✓ código (sem PDF)")
          : (res.inativo ? "INATIVO" : `✗ ${res.erro}`),
      };
      if (res.sucesso) ok++; else falha++;
    } catch (err) {
      console.error(`  ✗ ${err.message}`);
      entrada = { nome, cpf, codigoBarras: "", status: `✗ ${err.message}` };
      falha++;
      try {
        await garantirPagina();
        await page.goto("https://plataformadosprodutores.mag.com.br/s/", { waitUntil: "commit", timeout: 20000 }).catch(() => {});
        await sleep(2000);
      } catch {}
    }

    // Upsert: atualiza se já existe (retry), senão adiciona
    const idx = resultados.findIndex(r => r.cpf === cpf.replace(/\D/g, ""));
    if (idx >= 0) resultados[idx] = entrada; else resultados.push(entrada);

    gerarDoc(resultados);
    fs.writeFileSync(RESULTADOS_JSON, JSON.stringify(resultados, null, 2), "utf-8");
  }

  // Resultado final
  console.log(`\n╔════════════════════════════════════════════════╗`);
  console.log(`║  ✓ ${String(ok).padEnd(3)} sucesso   ✗ ${String(falha).padEnd(3)} falha               ║`);
  console.log(`╚════════════════════════════════════════════════╝`);
  console.log(`\n📁 ${BOLETOS_DIR}`);
  console.log(`📄 ${LISTA_DOC}`);
  if (falha > 0) {
    console.log("\n⚠ Falhas:");
    resultados.filter(r => r.status.startsWith("✗"))
              .forEach(r => console.log(`  - ${r.nome}: ${r.status}`));
  }

  await context.close().catch(() => {});
}

main().catch(err => {
  console.error("❌ Erro fatal:", err.message);
  process.exit(1);
});
