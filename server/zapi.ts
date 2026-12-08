/**
 * Evolution API WhatsApp Integration Helper
 * Servidor: http://31.97.85.41:8080
 *
 * Instâncias configuradas:
 *   - whatsapp-1 → Inadimplência + contato oficial nos templates (48 3372-6890)
 *   - whatsapp-2 → Aniversariantes + boas-vindas (48 99210-8365)
 *   - whatsapp-3 → Campanhas médicos - Anderson (48 99225-9899)
 */

import { getDb } from "./db";
import { whatsappEnvios } from "../drizzle/schema";
import mysql from "mysql2/promise";

// ── Configuração da Evolution API (lê do ambiente) ──────────────────────────
const EVOLUTION_BASE_URL = (process.env.EVOLUTION_API_URL || "http://31.97.85.41:8080").replace(/\/+$/, "");
const EVOLUTION_API_KEY  = process.env.EVOLUTION_API_KEY || "";
// Evolution v1.8.6 (porta 8080) não manda mais para contato novo ("bad-request", dez/2026).
// Instâncias já migradas para a v2.3.7 (projeto evolution-novo, porta 8081):
const EVOLUTION_V2_URL = (process.env.EVOLUTION_V2_URL || "http://31.97.85.41:8081").replace(/\/+$/, "");
// Usa a v2 automaticamente quando a instância de mesmo nome está conectada lá (checa a cada 60s).
const V2_ABERTA = new Map<string, boolean>();
async function checarV2(instancia: string) {
  try {
    const r = await fetch(`${EVOLUTION_V2_URL}/instance/connectionState/${instancia}`, { headers: { apikey: EVOLUTION_API_KEY }, signal: AbortSignal.timeout(8000) });
    const j: any = await r.json();
    const aberta = (j?.instance?.state || j?.state) === "open";
    if (V2_ABERTA.get(instancia) !== aberta) console.log(`[Evolution] ${instancia} → ${aberta ? "v2 (8081)" : "v1 (8080)"}`);
    V2_ABERTA.set(instancia, aberta);
  } catch {}
}
for (const i of ["whatsapp-1", "whatsapp-2", "whatsapp-3"]) { checarV2(i); setInterval(() => checarV2(i), 60000).unref?.(); }
export function ehV2(instancia: string): boolean { return V2_ABERTA.get(instancia) === true; }
export const EVOLUTION_V2_BASE = EVOLUTION_V2_URL;
/** Estado só no servidor novo (usado na tela de QR para não fechar por causa da conexão antiga). */
export async function conectadoNaV2(instancia: string): Promise<{ conectado: boolean }> {
  await checarV2(instancia);
  return { conectado: V2_ABERTA.get(instancia) === true };
}
export function evoBase(instancia: string): string { return ehV2(instancia) ? EVOLUTION_V2_URL : EVOLUTION_BASE_URL; }
/** Corpo de mídia no formato da versão da instância. */
function corpoMidia(instancia: string, numero: string, m: { mediatype: string; mimetype: string; media: string; fileName: string; caption: string }, delay = 1200) {
  return ehV2(instancia) ? { number: numero, ...m, delay } : { number: numero, mediaMessage: m, delay };
}
if (!EVOLUTION_API_KEY) {
  console.warn("[Evolution] AVISO: EVOLUTION_API_KEY não configurada — WhatsApp desativado");
}

console.log("[Evolution API] URL configurada:", EVOLUTION_BASE_URL);
console.log("[Evolution API] Key configurada:", EVOLUTION_API_KEY ? "***presente***" : "VAZIA");

// Instâncias disponíveis
export const INSTANCIAS = {
  inadimplencia: "whatsapp-1",   // (48) 3372-6890 — inadimplência e contato oficial
  aniversario:   "whatsapp-2",   // (48) 99210-8365 — aniversariantes e boas-vindas
  boasVindas:    "whatsapp-2",   // mesma instância do aniversário
  campanhas:     "whatsapp-1",   // campanhas manuais usam whatsapp-1 por padrão
  medicos:       "whatsapp-3",   // (48) 99225-9899 — Anderson — campanhas médicos
} as const;

// Mantido para compatibilidade com código existente que chama getZApiConfig()
export interface ZApiConfig {
  instanceId: string;
  token: string;
  clientToken: string;
}

export async function getZApiConfig(): Promise<ZApiConfig | null> {
  // Retorna config da instância padrão (whatsapp-1)
  return {
    instanceId: INSTANCIAS.campanhas,
    token: EVOLUTION_API_KEY,
    clientToken: "",
  };
}

/**
 * Formata o número de telefone para o padrão Evolution API (somente dígitos, com DDI)
 * Ex: "(48) 99999-9999" → "5548999999999"
 */
export function formatarTelefone(telefone: string): string {
  let digitos = telefone.replace(/\D/g, "");

  // 1) Remove DDI 55 se já presente
  if (digitos.startsWith("55") && digitos.length > 11) {
    digitos = digitos.slice(2);
  }

  // 2) Detecta DDD duplicado (ex: 484833376061 → 4833376061 ou 4848999999999 → 48999999999)
  //    Isso acontece quando o usuário digita DDD duas vezes
  if (digitos.length >= 12) {
    const ddd = digitos.slice(0, 2);
    const resto = digitos.slice(2);
    if (resto.startsWith(ddd)) {
      // DDD duplicado: remove o primeiro par
      digitos = resto;
    }
  }

  // 3) Agora digitos deve ter 10 ou 11 dígitos (sem DDI)
  //    Se tiver 10 dígitos, o número após o DDD tem apenas 8 dígitos — precisa do 9
  if (digitos.length === 10) {
    const ddd = digitos.slice(0, 2);
    const numero = digitos.slice(2); // 8 dígitos
    digitos = ddd + "9" + numero; // sempre adiciona o 9 quando tem 10 dígitos
  }

  // 4) Garante DDI 55
  return `55${digitos}`;
}

/** Se a instância não está conectada, devolve a mensagem de erro certa (senão null). */
async function instanciaDesconectada(instancia: string): Promise<string | null> {
  try {
    const r = await fetch(`${evoBase(instancia)}/instance/connectionState/${instancia}`, { headers: { apikey: EVOLUTION_API_KEY }, signal: AbortSignal.timeout(10000) });
    const j: any = await r.json();
    const estado = j?.instance?.state || j?.state;
    if (estado && estado !== "open") return `O WhatsApp ${instancia} está desconectado. Reconecte em Configurações → WhatsApp (QR Code).`;
  } catch {}
  return null;
}

/**
 * Envia uma mensagem de texto via Evolution API com timeout de 30 segundos
 * @param instancia Nome da instância (whatsapp-1 ou whatsapp-2)
 */
export async function enviarMensagemEvolution(
  telefone: string,
  mensagem: string,
  instancia: string = INSTANCIAS.campanhas
): Promise<{ sucesso: boolean; erro?: string }> {
  const numero = formatarTelefone(telefone);
  if (numero.length < 12) {
    return { sucesso: false, erro: `Número inválido: ${telefone}` };
  }

  try {
    const url = `${evoBase(instancia)}/message/sendText/${instancia}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 segundos de timeout
    
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": EVOLUTION_API_KEY,
        },
        body: JSON.stringify(ehV2(instancia)
          ? { number: numero, text: mensagem, delay: 1200 }
          // Evolution 1.8 exige textMessage/options
          : { number: numero, textMessage: { text: mensagem }, options: { delay: 1200 }, text: mensagem, delay: 1200 }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!resp.ok) {
        const body = await resp.text();
        // Detecta número sem WhatsApp (exists: false)
        if (body.includes('"exists":false') || body.includes('"exists": false')) {
          return { sucesso: false, erro: (await instanciaDesconectada(instancia)) || `Número ${numero} não tem WhatsApp cadastrado. Verifique o número do cliente.` };
        }
        if (body.includes("Connection Closed")) return { sucesso: false, erro: `O WhatsApp ${instancia} está desconectado. Reconecte em Configurações → WhatsApp (QR Code).` };
        return { sucesso: false, erro: `Evolution API erro ${resp.status}: ${body.substring(0, 200)}` };
      }

      return { sucesso: true };
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);
      if (fetchErr.name === 'AbortError') {
        return { sucesso: false, erro: `Timeout ao enviar para ${numero} (30s)` };
      }
      throw fetchErr;
    }
  } catch (err: any) {
    return { sucesso: false, erro: err.message || "Erro desconhecido" };
  }
}

// URL do vídeo de boas-vindas hospedado no CDN
const MIDIA_TIMEOUT_MS = 120000;

/**
 * O servidor da Evolution não alcança mais o domínio do app (ETIMEDOUT na rede do Railway),
 * e base64 de vídeo grande quebra a Evolution 1.8. Se a mídia é um arquivo de client/public,
 * usamos a cópia idêntica do GitHub (mesmo arquivo, mesmo formato).
 */
async function prepararMidia(url: string): Promise<string> {
  try {
    const u = new URL(url, "https://app.barcellosseguros.com.br");
    if (!u.hostname.endsWith("barcellosseguros.com.br") || u.hostname.startsWith("evolution.")) return url;
    const nome = decodeURIComponent(u.pathname).replace(/^\/+/, "");
    if (!nome || nome.includes("..")) return url;
    const fs = await import("fs/promises");
    const path = await import("path");
    for (const dir of ["dist/public", "client/public"]) {
      try {
        await fs.access(path.resolve(process.cwd(), dir, nome));
        return `https://raw.githubusercontent.com/asbarcellos31-art/barcellos-gestao/main/client/public/${nome.split("/").map(encodeURIComponent).join("/")}`;
      } catch {}
    }
  } catch {}
  return url;
}

export const VIDEO_BOAS_VINDAS_URL = "https://github.com/asbarcellos31-art/barcellos-gestao/releases/download/v-assets-1/boas-vindas-barcellos.mp4";

/**
 * Envia um vídeo como mídia via Evolution API
 */
export async function enviarVideoEvolution(
  telefone: string,
  videoUrl: string,
  caption: string,
  instancia: string = INSTANCIAS.boasVindas
): Promise<{ sucesso: boolean; erro?: string }> {
  const numero = formatarTelefone(telefone);
  if (numero.length < 12) {
    return { sucesso: false, erro: `Número inválido: ${telefone}` };
  }

  try {
    const url = `${evoBase(instancia)}/message/sendMedia/${instancia}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MIDIA_TIMEOUT_MS); // vídeo/mídia: Evolution baixa e sobe o arquivo antes de responder
    
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": EVOLUTION_API_KEY,
        },
        body: JSON.stringify(corpoMidia(instancia, numero, {
          mediatype: "video",
          mimetype: "video/mp4",
          media: await prepararMidia(videoUrl),
          fileName: "video.mp4",
          caption: caption,
        })),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!resp.ok) {
        const body = await resp.text();
        // Detecta número sem WhatsApp (exists: false)
        if (body.includes('"exists":false') || body.includes('"exists": false')) {
          return { sucesso: false, erro: (await instanciaDesconectada(instancia)) || `Número ${numero} não tem WhatsApp cadastrado. Verifique o número do cliente.` };
        }
        if (body.includes("Connection Closed")) return { sucesso: false, erro: `O WhatsApp ${instancia} está desconectado. Reconecte em Configurações → WhatsApp (QR Code).` };
        return { sucesso: false, erro: `Evolution API erro ${resp.status}: ${body.substring(0, 200)}` };
      }

      return { sucesso: true };
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);
      if (fetchErr.name === 'AbortError') {
        return { sucesso: false, erro: `Timeout ao enviar vídeo para ${numero} (${MIDIA_TIMEOUT_MS / 1000}s)` };
      }
      throw fetchErr;
    }
  } catch (err: any) {
    return { sucesso: false, erro: err.message || "Erro desconhecido" };
  }
}

/**
 * Envia mídia genérica (imagem, vídeo, documento) via Evolution API com timeout de 30 segundos
 * @param mediaType "image" | "video" | "document" | "audio"
 */
export async function enviarMidiaEvolution(
  telefone: string,
  mediaUrl: string,
  mediaType: "image" | "video" | "document" | "audio",
  caption: string,
  instancia: string = INSTANCIAS.campanhas,
  nomeArquivo?: string
): Promise<{ sucesso: boolean; erro?: string }> {
  const numero = formatarTelefone(telefone);
  if (numero.length < 12) {
    return { sucesso: false, erro: `Número inválido: ${telefone}` };
  }

  try {
    const url = `${evoBase(instancia)}/message/sendMedia/${instancia}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MIDIA_TIMEOUT_MS); // vídeo/mídia: Evolution baixa e sobe o arquivo antes de responder
    
    try {
      // Determina mimetype e nome do arquivo baseado no tipo
      const mimetypeMap: Record<string, string> = {
        image: "image/jpeg",
        video: "video/mp4",
        document: "application/pdf",
        audio: "audio/mpeg",
      };
      const extMap: Record<string, string> = {
        image: "jpg",
        video: "mp4",
        document: "pdf",
        audio: "mp3",
      };
      const mimetype = mimetypeMap[mediaType] || "application/octet-stream";
      const fileName = nomeArquivo || `arquivo.${extMap[mediaType] || "bin"}`;

      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": EVOLUTION_API_KEY,
        },
        body: JSON.stringify(corpoMidia(instancia, numero, {
          mediatype: mediaType,
          mimetype,
          media: await prepararMidia(mediaUrl),
          fileName,
          caption: caption,
        })),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!resp.ok) {
        const body = await resp.text();
        // Detecta número sem WhatsApp (exists: false)
        if (body.includes('"exists":false') || body.includes('"exists": false')) {
          return { sucesso: false, erro: (await instanciaDesconectada(instancia)) || `Número ${numero} não tem WhatsApp cadastrado. Verifique o número do cliente.` };
        }
        if (body.includes("Connection Closed")) return { sucesso: false, erro: `O WhatsApp ${instancia} está desconectado. Reconecte em Configurações → WhatsApp (QR Code).` };
        return { sucesso: false, erro: `Evolution API erro ${resp.status}: ${body.substring(0, 200)}` };
      }

      return { sucesso: true };
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);
      if (fetchErr.name === 'AbortError') {
        return { sucesso: false, erro: `Timeout ao enviar mídia para ${numero} (${MIDIA_TIMEOUT_MS / 1000}s)` };
      }
      throw fetchErr;
    }
  } catch (err: any) {
    return { sucesso: false, erro: err.message || "Erro desconhecido" };
  }
}

/**
 * Mantido para compatibilidade — redireciona para Evolution API
 */
export async function enviarMensagemWhatsapp(
  telefone: string,
  mensagem: string,
  config?: ZApiConfig
): Promise<{ sucesso: boolean; erro?: string }> {
  return enviarMensagemEvolution(telefone, mensagem);
}

/**
 * Verifica se a Evolution API está respondendo (simples health check)
 */
export async function verificarConexaoEvolution(instancia: string): Promise<{ conectado: boolean; erro?: string }> {
  try {
    const url = `${evoBase(instancia)}/instance/fetchInstances`;
    console.log(`[Evolution] Tentando: GET ${url} (instancia: ${instancia})`);
    const resp = await fetch(url, {
      method: "GET",
      headers: { "apikey": EVOLUTION_API_KEY },
    });
    
    if (!resp.ok) {
      console.error(`[Evolution] Resposta não OK: ${resp.status}`);
      return { conectado: false, erro: `Status ${resp.status}` };
    }
    
    const instances = await resp.json() as any[];
    // Evolution v2 retorna array direto, sem wrapper "instance"
    // Suporta tanto v1 (com wrapper) quanto v2 (sem wrapper) para compatibilidade
    const inst = instances.find((i: any) => {
      const name = i.instance?.instanceName ?? i.name ?? i.instanceName;
      return name === instancia;
    });
    
    if (!inst) {
      return { conectado: false, erro: "Instância não encontrada" };
    }
    
    // v2: campo "connectionStatus" no nível raiz
    // v1: campo "status" dentro de "instance"
    const status = inst.connectionStatus ?? inst.instance?.status ?? inst.status;
    const conectado = status === "open";
    return { conectado };
  } catch (err: any) {
    console.error(`[Evolution] ERRO em verificarConexaoEvolution:`, err.message, err.cause?.message || "");
    return { conectado: false, erro: err.message };
  }
}

/**
 * Reconecta uma instância da Evolution API
 */
export async function reconectarInstancia(instancia: string): Promise<{
  sucesso: boolean;
  mensagem: string;
}> {
  try {
    const url = `${evoBase(instancia)}/instance/restart/${instancia}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "apikey": EVOLUTION_API_KEY },
    });
    if (!resp.ok) {
      return { sucesso: false, mensagem: `Erro ao reconectar: ${resp.status}` };
    }
    return { sucesso: true, mensagem: `Instância ${instancia} reconectada com sucesso` };
  } catch (err: any) {
    return { sucesso: false, mensagem: `Erro: ${err.message}` };
  }
}

/**
 * Envia mensagem com retry automático em caso de erro de conexão
 */
export async function enviarMensagemComRetry(
  telefone: string,
  mensagem: string,
  instancia: string = INSTANCIAS.campanhas,
  maxTentativas: number = 3
): Promise<{ sucesso: boolean; erro?: string }> {
  for (let i = 0; i < maxTentativas; i++) {
    const resultado = await enviarMensagemEvolution(telefone, mensagem, instancia);
    if (resultado.sucesso) {
      return resultado;
    }
    
    // Se erro é "Connection Closed", tenta reconectar
    if (resultado.erro?.includes("Connection Closed")) {
      await new Promise(r => setTimeout(r, 2000)); // Aguarda 2s antes de reconectar
      const reconexao = await reconectarInstancia(instancia);
      if (reconexao.sucesso) {
        console.log(`[WA] Reconexão bem-sucedida, tentando novamente...`);
      } else {
        console.log(`[WA] Falha ao reconectar: ${reconexao.mensagem}`);
      }
    }
    
    // Aguarda antes de tentar novamente
    if (i < maxTentativas - 1) {
      await new Promise(r => setTimeout(r, 1000 * (i + 1)));
    }
  }
  
  return { sucesso: false, erro: "Falha após múltiplas tentativas" };
}

/**
 * Registra um envio de WhatsApp no banco de dados
 */
export async function registrarEnvioWhatsapp(dados: {
  campanhaId?: number;
  nome?: string;
  telefone: string;
  mensagem: string;
  tipo: string;
  status: string;
  erro?: string;
}): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    
    await db.insert(whatsappEnvios).values({
      campanhaId: dados.campanhaId,
      nome: dados.nome,
      telefone: dados.telefone,
      mensagem: dados.mensagem,
      tipo: dados.tipo,
      status: dados.status,
      erro: dados.erro,
    });
  } catch (err) {
    console.error("[WA] Erro ao registrar envio:", err);
  }
}
