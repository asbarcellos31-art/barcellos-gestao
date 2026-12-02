import { useState, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, Cell, PieChart, Pie
} from "recharts";
import { Printer, Download, TrendingUp, TrendingDown, DollarSign, Target, AlertTriangle, BarChart2, ExternalLink } from "lucide-react";

const MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
const MESES_ABR = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const CORES_GRAFICO = ["#3b82f6","#8b5cf6","#22c55e","#f59e0b","#ef4444","#06b6d4","#ec4899"];
const ANOS = Array.from({ length: 10 }, (_, i) => 2020 + i);

const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const fmtPct = (v: number) => `${v.toFixed(1)}%`;

const CATEGORIAS_RECEITA = [
  { cat: "Comissões Total", sub: null },
  { cat: "Comissões Total", sub: "Carteira" },
  { cat: "Comissões Total", sub: "Angariação" },
  { cat: "(-) Estornos", sub: null },
];
const CATEGORIAS_DESPESA = [
  { cat: "Salários e Remunerações", sub: null },
  { cat: "Comissões Pagas", sub: null },
  { cat: "Contador", sub: null },
  { cat: "Combustível", sub: null },
  { cat: "Alimentação", sub: null },
  { cat: "Material Escritório", sub: null },
  { cat: "Outras Despesas", sub: null },
  { cat: "Cartão de Crédito", sub: null },
  { cat: "Marketing", sub: null },
  { cat: "Luz", sub: null },
  { cat: "Condomínio", sub: null },
  { cat: "Internet", sub: null },
  { cat: "Impostos", sub: null },
];

function getVal(lancamentos: any[], tipo: string, cat: string, sub?: string | null): number {
  const row = lancamentos.find(
    (l: any) => l.tipo === tipo && l.categoria === cat &&
      (sub === undefined ? true : (sub === null ? l.subcategoria === null : l.subcategoria === sub))
  );
  return row ? parseFloat(row.valor) : 0;
}

function KpiCard({ label, value, sub, color, icon: Icon, onClick }: { label: string; value: string; sub?: string; color: string; icon?: any; onClick?: () => void }) {
  return (
    <div
      className={`bg-white rounded-xl shadow-sm overflow-hidden print:shadow-none print:border ${onClick ? "cursor-pointer hover:shadow-md hover:scale-[1.02] transition-all" : ""}`}
      style={{ borderLeft: `4px solid ${color}` }}
      onClick={onClick}
    >
      <div className="p-4">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-gray-500 font-semibold uppercase tracking-wide">{label}</span>
          {onClick ? <ExternalLink className="h-3.5 w-3.5 text-gray-300" /> : Icon && <Icon className="h-4 w-4" style={{ color }} />}
        </div>
        <div className="text-xl font-bold text-gray-800">{value}</div>
        {sub && <div className="text-xs text-gray-500 mt-0.5">{sub}</div>}
      </div>
    </div>
  );
}

type ModalTipo = "receita" | "despesa-barcellos" | "lucro" | "despesas-pagas" | "pendentes" | "lucro-acumulado" | "receita-acumulada" | null;

function ComparativoMensalSection({ comp }: { comp: any }) {
  const anosDisponiveis: number[] = comp?.anos ?? [];
  const meses: string[] = comp?.meses ?? MESES_ABR;

  const dadosTabela = useMemo(() => {
    if (!comp) return [];
    return meses.map((mes, mesIdx) => {
      const row: Record<string, any> = { mes };
      anosDisponiveis.forEach((ano, anoIdx) => {
        row[ano] = comp.dados[ano]?.[mesIdx] ?? 0;
        if (mesIdx > 0) {
          const prev = comp.dados[ano]?.[mesIdx - 1] ?? 0;
          row[`var_${ano}`] = prev > 0 ? (row[ano] - prev) / prev : null;
        } else {
          row[`var_${ano}`] = null;
        }
        if (anoIdx > 0) {
          const anoAnterior = anosDisponiveis[anoIdx - 1];
          const prevYoY = comp.dados[anoAnterior]?.[mesIdx] ?? 0;
          row[`yoy_${ano}`] = prevYoY > 0 ? (row[ano] - prevYoY) / prevYoY : null;
        } else {
          row[`yoy_${ano}`] = null;
        }
      });
      return row;
    });
  }, [comp, meses, anosDisponiveis]);

  const totaisAnuais = useMemo(() => {
    if (!comp) return {} as Record<number, number>;
    const tot: Record<number, number> = {};
    anosDisponiveis.forEach((ano) => {
      tot[ano] = (comp.dados[ano] ?? []).reduce((s: number, v: number) => s + v, 0);
    });
    return tot;
  }, [comp, anosDisponiveis]);

  const anosGrafico = anosDisponiveis.slice(-3);
  const graficoData = meses.map((mes, i) => {
    const row: Record<string, any> = { mes };
    anosGrafico.forEach((ano) => { row[ano] = comp?.dados[ano]?.[i] ?? 0; });
    return row;
  });

  const fmtPct2 = (v: number) => `${(v * 100).toFixed(1)}%`;

  return (
    <section className="space-y-4 print:break-inside-avoid">
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Comparativo Mensal — Últimos 3 Anos</h2>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Receita Mensal — {anosGrafico.join(", ")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={graficoData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => fmt(v)} />
              <Legend />
              {anosGrafico.map((ano, i) => (
                <Line key={ano} type="monotone" dataKey={ano} name={String(ano)} stroke={CORES_GRAFICO[i]} strokeWidth={2} dot={{ r: 3 }} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-muted/50">
              <th className="text-left py-2 px-3 sticky left-0 bg-muted/50">MÊS</th>
              {anosDisponiveis.map((ano) => (
                <th key={ano} className="text-right py-2 px-2 min-w-[80px]">{ano}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dadosTabela.map((row) => (
              <tr key={row.mes} className="border-b hover:bg-muted/20">
                <td className="py-1.5 px-3 font-medium sticky left-0 bg-background">{row.mes}</td>
                {anosDisponiveis.map((ano) => (
                  <td key={ano} className="text-right py-1.5 px-2">
                    <div>{row[ano] > 0 ? fmt(row[ano]) : "—"}</div>
                    {row[`var_${ano}`] !== null && row[`var_${ano}`] !== undefined && row[ano] > 0 && (
                      <div className={`text-[10px] ${row[`var_${ano}`] >= 0 ? "text-green-600" : "text-red-500"}`} title="Variação vs mês anterior">
                        {row[`var_${ano}`] >= 0 ? "▲" : "▼"} {fmtPct2(Math.abs(row[`var_${ano}`]))}
                      </div>
                    )}
                    {row[`yoy_${ano}`] !== null && row[`yoy_${ano}`] !== undefined && row[ano] > 0 && (
                      <div className={`text-[10px] font-medium ${row[`yoy_${ano}`] >= 0 ? "text-blue-600" : "text-orange-500"}`} title="Variação vs mesmo mês ano anterior">
                        YoY {row[`yoy_${ano}`] >= 0 ? "▲" : "▼"} {fmtPct2(Math.abs(row[`yoy_${ano}`]))}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-muted/30 font-bold">
              <td className="py-1.5 px-3 sticky left-0 bg-muted/30">TOTAL ANUAL</td>
              {anosDisponiveis.map((ano) => (
                <td key={ano} className="text-right py-1.5 px-2">{totaisAnuais[ano] > 0 ? fmt(totaisAnuais[ano]) : "—"}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export default function RelatorioFinanceiro() {
  const hoje = new Date();
  const [mes, setMes] = useState(hoje.getMonth() + 1);
  const [ano, setAno] = useState(hoje.getFullYear());
  const printRef = useRef<HTMLDivElement>(null);
  const [modal, setModal] = useState<ModalTipo>(null);
  const [, navigate] = useLocation();

  // ── Queries ────────────────────────────────────────────────────────────────
  const { data: dreMes } = trpc.financeiro.drePorMes.useQuery({ mes, ano });
  const { data: dreAno } = trpc.financeiro.drePorAno.useQuery({ ano });
  const { data: metas } = trpc.financeiro.metasPorAno.useQuery({ ano });
  const { data: carteiraMensal } = trpc.financeiro.carteiraMensal.useQuery({ ano });
  const { data: resumoDre } = trpc.financeiro.resumoDre.useQuery({ ano });
  const { data: metricasContas } = trpc.contas.metricas.useQuery({ mes, ano });
  const { data: resumoMensalContas } = trpc.contas.resumoMensal.useQuery({ ano });
  const { data: comp } = trpc.financeiro.comparativoMensal.useQuery();
  const { data: contasMes } = trpc.contas.listar.useQuery({ mes, ano });
  const { data: metricasInadimpl } = trpc.inadimplentes.metricas.useQuery({ mes, ano });
  const { data: metricasComissoes } = trpc.comissoes.metricas.useQuery({ mes, ano });
  const { data: resumoCorretores } = trpc.comissoes.resumoPorCorretor.useQuery({ mes, ano });
  const { data: uploadsExtrato } = trpc.extratoBancario.listarUploads.useQuery();
  const { data: resumoVendas = [] } = trpc.vendas.resumoMensal.useQuery({ ano });

  // ── Cálculos do mês ────────────────────────────────────────────────────────
  const lancMes = dreMes ?? [];
  const receitaMes = getVal(lancMes, "RECEITA", "Comissões Total", null);
  const estornosMes = getVal(lancMes, "RECEITA", "(-) Estornos", null);
  const receitaLiquidaMes = receitaMes - estornosMes;
  const despesaMes = CATEGORIAS_DESPESA.reduce((s, c) => s + getVal(lancMes, "DESPESA", c.cat, c.sub), 0);
  // lucroMes e margemMes calculados após despesaBarcellos (definida mais abaixo com contasMes)

  const metaMes = metas?.find((m: any) => m.mes === mes);
  const metaReceita = metaMes ? parseFloat(metaMes.metaReceita) : 0;
  const vendasMes = Number((resumoVendas as any[]).find((v: any) => Number(v.mes) === mes)?.faturamento || 0);
  const pctMeta = metaReceita > 0 ? (vendasMes / metaReceita) * 100 : 0;

  // ── Cálculos anuais ────────────────────────────────────────────────────────
  const lancAno = dreAno ?? [];
  const receitaAno = lancAno
    .filter((l: any) => l.tipo === "RECEITA" && l.categoria === "Comissões Total" && l.subcategoria === null)
    .reduce((s: number, l: any) => s + parseFloat(l.valor), 0);
  const despesaAno = lancAno
    .filter((l: any) => l.tipo === "DESPESA")
    .reduce((s: number, l: any) => s + parseFloat(l.valor), 0);
  const lucroAno = receitaAno - despesaAno;

  // ── Extrato do mês ─────────────────────────────────────────────────────────
  const extratoMes = uploadsExtrato?.find((u: any) => u.mes === mes && u.ano === ano);
  const { data: lancamentosExtrato = [] } = trpc.extratoBancario.listarLancamentosPorMes.useQuery(
    { mes, ano },
    { enabled: mes > 0 && ano > 0 }
  );

  // ── Gráfico: receita x despesa mensal (ano) ───────────────────────────────
  const graficoDre = useMemo(() => {
    return MESES_ABR.map((m, i) => {
      const idx = i + 1;
      const rec = lancAno
        .filter((l: any) => l.mes === idx && l.tipo === "RECEITA" && l.categoria === "Comissões Total" && l.subcategoria === null)
        .reduce((s: number, l: any) => s + parseFloat(l.valor), 0);
      const desp = lancAno
        .filter((l: any) => l.mes === idx && l.tipo === "DESPESA")
        .reduce((s: number, l: any) => s + parseFloat(l.valor), 0);
      const meta = metas?.find((mm: any) => mm.mes === idx);
      return {
        mes: m,
        Receita: rec,
        Despesa: desp,
        Lucro: rec - desp,
        Meta: meta ? parseFloat(meta.metaReceita) : 0,
      };
    });
  }, [lancAno, metas]);

  // ── Gráfico: carteira x angariação mensal ─────────────────────────────────
  const graficoCarteira = useMemo(() => {
    return MESES_ABR.map((m, i) => {
      const idx = i + 1;
      const cart = carteiraMensal?.carteira?.[idx - 1] ?? 0;
      const ang = carteiraMensal?.angariacao?.[idx - 1] ?? 0;
      return { mes: m, Carteira: cart, Angariação: ang };
    });
  }, [carteiraMensal]);

  // ── Gastos por categoria (mês) ─────────────────────────────────────────────
  const gastosCat = useMemo(() => {
    return CATEGORIAS_DESPESA
      .map(c => ({ nome: c.cat, valor: getVal(lancMes, "DESPESA", c.cat, c.sub) }))
      .filter(c => c.valor > 0)
      .sort((a, b) => b.valor - a.valor);
  }, [lancMes]);

  const isDistribuicao = (cat: string) => cat === "DISTRIBUICAO" || cat === "Distribuição";

  // ── Contas por categoria (mês) — exclui RECEITA; inclui as despesas geradas pelo extrato, igual ao Contas a Pagar ──
  const contasPorCat = useMemo(() => {
    if (!contasMes) return [];
    const map: Record<string, { pago: number; pendente: number }> = {};
    for (const c of contasMes) {
      if ((c as any).tipo === "RECEITA") continue;
      const key = isDistribuicao(c.categoria)
        ? ((c as any).vinculo ?? c.descricao ?? "DISTRIBUICAO")
        : c.categoria;
      if (!map[key]) map[key] = { pago: 0, pendente: 0 };
      const v = parseFloat(c.valorPago ?? c.valor ?? "0");
      if (c.status === "PAGO") map[key].pago += v;
      else map[key].pendente += v;
    }
    return Object.entries(map).map(([cat, vals]) => ({ cat, ...vals })).sort((a, b) => (b.pago + b.pendente) - (a.pago + a.pendente));
  }, [contasMes]);

  const totalPago = contasMes?.filter((c: any) => c.status === "PAGO" && (c as any).tipo !== "RECEITA").reduce((s: number, c: any) => s + parseFloat(c.valorPago ?? c.valor ?? "0"), 0) ?? 0;
  const totalPendente = contasMes?.filter((c: any) => c.status !== "PAGO" && (c as any).tipo !== "RECEITA").reduce((s: number, c: any) => s + parseFloat(c.valor ?? "0"), 0) ?? 0;
  const totalDistribuicao = contasMes?.filter((c: any) => isDistribuicao(c.categoria)).reduce((s: number, c: any) => s + parseFloat(c.valorPago ?? c.valor ?? "0"), 0) ?? 0;
  const despesaBarcellos = totalPago - totalDistribuicao;
  const lucroMes = receitaMes - despesaBarcellos;
  const margemMes = receitaMes > 0 ? (lucroMes / receitaMes) * 100 : 0;

  // ── Distribuição por pessoa — todos os extratos do mês ──────────────────────
  const distribuicaoPorPessoa = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of lancamentosExtrato as any[]) {
      if (!isDistribuicao(l.categoria)) continue;
      if (l.tipo !== "Saída") continue;
      const pessoa = l.vinculo ?? "SEM VÍNCULO";
      map[pessoa] = (map[pessoa] || 0) + parseFloat(l.valor ?? "0");
    }
    return Object.entries(map).map(([pessoa, total]) => ({ pessoa, total })).sort((a, b) => b.total - a.total);
  }, [lancamentosExtrato]);

  // ── Cores do gráfico de pizza ──────────────────────────────────────────────
  const CORES = ["#3b82f6","#8b5cf6","#22c55e","#f59e0b","#ef4444","#06b6d4","#ec4899","#f97316","#84cc16","#a855f7","#14b8a6","#fb923c","#e11d48"];

  function handlePrint() {
    window.print();
  }

  const [baixando, setBaixando] = useState(false);
  async function handleBaixarPdf() {
    const container = printRef.current;
    if (!container) return;
    setBaixando(true);
    const ocultos: HTMLElement[] = [];
    try {
      const { toJpeg } = await import("html-to-image");
      const { jsPDF } = await import("jspdf");
      container.querySelectorAll<HTMLElement>(".print\\:hidden").forEach(el => { el.style.display = "none"; ocultos.push(el); });
      await new Promise(r => setTimeout(r, 200));
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margem = 8;
      const largura = pageW - margem * 2;
      let y = margem;
      const blocos = Array.from(container.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.offsetHeight > 0);
      for (const el of blocos) {
        const url = await toJpeg(el, { quality: 0.92, backgroundColor: "#ffffff", pixelRatio: 2 });
        const img = new Image();
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = url; });
        if (!img.width || !img.height) continue;
        const altura = (img.height / img.width) * largura;
        if (altura <= pageH - margem * 2) {
          if (y + altura > pageH - margem) { pdf.addPage(); y = margem; }
          pdf.addImage(url, "JPEG", margem, y, largura, altura);
          y += altura + 4;
        } else {
          // Bloco maior que uma página: fatia em várias páginas
          const pxPorMm = img.width / largura;
          const fatiaPx = Math.floor((pageH - margem * 2) * pxPorMm);
          if (y > margem) { pdf.addPage(); y = margem; }
          for (let topo = 0; topo < img.height; topo += fatiaPx) {
            const h = Math.min(fatiaPx, img.height - topo);
            const cv = document.createElement("canvas");
            cv.width = img.width; cv.height = h;
            cv.getContext("2d")!.drawImage(img, 0, topo, img.width, h, 0, 0, img.width, h);
            if (topo > 0) pdf.addPage();
            pdf.addImage(cv.toDataURL("image/jpeg", 0.92), "JPEG", margem, margem, largura, h / pxPorMm);
            y = margem + h / pxPorMm + 4;
          }
        }
      }
      pdf.save(`Relatorio Financeiro - ${MESES[mes - 1]} ${ano}.pdf`);
    } catch (e) {
      console.error(e);
      alert("Não foi possível gerar o PDF.");
    } finally {
      ocultos.forEach(el => { el.style.display = ""; });
      setBaixando(false);
    }
  }

  return (
    <AppLayout>
      <div ref={printRef} className="p-6 space-y-6 print:p-4 print:space-y-4">

        {/* Cabeçalho */}
        <div className="flex items-center justify-between print:mb-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 print:text-xl">Relatório Financeiro</h1>
            <p className="text-sm text-gray-500">{MESES[mes - 1]} {ano} — visão completa</p>
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <Select value={String(mes)} onValueChange={v => setMes(Number(v))}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MESES.map((m, i) => <SelectItem key={i+1} value={String(i+1)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={String(ano)} onValueChange={v => setAno(Number(v))}>
              <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ANOS.map(a => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" className="gap-2" onClick={handlePrint}>
              <Printer className="h-4 w-4" /> Imprimir
            </Button>
            <Button className="gap-2" onClick={handleBaixarPdf} disabled={baixando}>
              <Download className="h-4 w-4" /> {baixando ? "Gerando..." : "Baixar PDF"}
            </Button>
          </div>
        </div>

        {/* ── KPIs do mês ── */}
        <section>
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Resumo do Mês — {MESES[mes-1]}</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <KpiCard label="Receita Bruta" value={fmt(receitaMes)} color="#22c55e" icon={TrendingUp} onClick={() => setModal("receita")} />
            <KpiCard label="Despesa Barcellos" value={fmt(despesaBarcellos)} color="#ef4444" icon={TrendingDown} onClick={() => setModal("despesa-barcellos")} />
            <KpiCard label="Lucro Líquido" value={fmt(lucroMes)} sub={fmtPct(margemMes) + " de margem"} color={lucroMes >= 0 ? "#3b82f6" : "#ef4444"} icon={DollarSign} onClick={() => setModal("lucro")} />
            <KpiCard label="Meta Vendas" value={metaReceita > 0 ? fmt(metaReceita) : "—"} sub={metaReceita > 0 ? `${fmt(vendasMes)} realizado — ${fmtPct(pctMeta)}` : "Sem meta"} color={pctMeta >= 100 ? "#22c55e" : pctMeta >= 80 ? "#f59e0b" : "#ef4444"} icon={Target} onClick={() => navigate("/metas")} />
            <KpiCard label="Despesas Pagas" value={fmt(totalPago)} sub="Contas a Pagar" color="#06b6d4" icon={DollarSign} onClick={() => setModal("despesas-pagas")} />
            <KpiCard label="Pendentes" value={fmt(totalPendente)} sub="A pagar" color="#f59e0b" icon={AlertTriangle} onClick={() => setModal("pendentes")} />
          </div>
        </section>

        {/* ── KPIs anuais ── */}
        <section>
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Acumulado {ano}</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard label="Receita Acumulada" value={fmt(receitaAno)} color="#22c55e" icon={TrendingUp} onClick={() => setModal("receita-acumulada")} />
            <KpiCard label="Despesas Acumuladas" value={fmt(despesaAno)} color="#ef4444" icon={TrendingDown} onClick={() => navigate("/financeiro")} />
            <KpiCard label="Lucro Acumulado" value={fmt(lucroAno)} sub={receitaAno > 0 ? fmtPct((lucroAno / receitaAno) * 100) + " de margem" : ""} color={lucroAno >= 0 ? "#3b82f6" : "#ef4444"} icon={DollarSign} onClick={() => setModal("lucro-acumulado")} />

            <KpiCard label="Inadimplência" value={metricasInadimpl ? String(metricasInadimpl.total ?? 0) + " clientes" : "—"} sub={metricasInadimpl ? fmt(parseFloat(metricasInadimpl.totalValor ?? "0")) : ""} color="#f59e0b" icon={AlertTriangle} onClick={() => navigate("/inadimplentes")} />
          </div>
        </section>

        {/* ── Comparativo Mensal Multi-Ano ── */}
        {comp && (
          <ComparativoMensalSection comp={comp} />
        )}

        {/* ── Gráfico: Receita x Despesa x Meta ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Receita x Despesa x Meta — {ano}</h2>
          <Card>
            <CardContent className="pt-4">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={graficoDre} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `${(v/1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => fmt(Number(v))} />
                  <Legend />
                  <Bar dataKey="Receita" fill="#22c55e" radius={[3,3,0,0]} />
                  <Bar dataKey="Despesa" fill="#ef4444" radius={[3,3,0,0]} />
                  <Line type="monotone" dataKey="Meta" stroke="#f59e0b" strokeWidth={2} dot={false} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        {/* ── Gráfico: Lucro mensal ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Lucro Mensal — {ano}</h2>
          <Card>
            <CardContent className="pt-4">
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={graficoDre} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `${(v/1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => fmt(Number(v))} />
                  <Line type="monotone" dataKey="Lucro" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        {/* ── DRE do mês ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">DRE — {MESES[mes-1]} {ano}</h2>
          <div className="grid md:grid-cols-2 gap-4">
            {/* Receitas */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm text-green-700">Receitas</CardTitle></CardHeader>
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <tbody>
                    {CATEGORIAS_RECEITA.map((c, i) => {
                      const v = getVal(lancMes, "RECEITA", c.cat, c.sub);
                      return (
                        <tr key={i} className={`border-b ${c.sub ? "bg-gray-50/50 text-xs" : ""}`}>
                          <td className={`p-2 ${c.sub ? "pl-6 text-gray-500" : "font-medium"}`}>{c.sub ? `└ ${c.sub}` : c.cat}</td>
                          <td className="p-2 text-right font-mono text-green-700">{v > 0 ? fmt(v) : "—"}</td>
                        </tr>
                      );
                    })}
                    <tr className="bg-green-50 font-bold">
                      <td className="p-2 text-green-800">Receita Líquida</td>
                      <td className="p-2 text-right font-mono text-green-800">{fmt(receitaLiquidaMes)}</td>
                    </tr>
                  </tbody>
                </table>
              </CardContent>
            </Card>
            {/* Despesas */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm text-red-700">Despesas</CardTitle></CardHeader>
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <tbody>
                    {CATEGORIAS_DESPESA.map((c, i) => {
                      const v = getVal(lancMes, "DESPESA", c.cat, c.sub);
                      return (
                        <tr key={i} className="border-b">
                          <td className="p-2">{c.cat}</td>
                          <td className="p-2 text-right font-mono text-red-700">{v > 0 ? fmt(v) : "—"}</td>
                        </tr>
                      );
                    })}
                    <tr className="bg-red-50 font-bold">
                      <td className="p-2 text-red-800">Total Despesas</td>
                      <td className="p-2 text-right font-mono text-red-800">{fmt(despesaMes)}</td>
                    </tr>
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
          {/* Resultado */}
          <Card className="mt-2" style={{ borderLeft: `4px solid ${lucroMes >= 0 ? "#3b82f6" : "#ef4444"}` }}>
            <CardContent className="py-3 flex items-center justify-between">
              <span className="font-bold text-gray-700">Resultado do Mês</span>
              <span className={`text-xl font-black ${lucroMes >= 0 ? "text-blue-700" : "text-red-700"}`}>{fmt(lucroMes)}</span>
            </CardContent>
          </Card>
        </section>

        {/* ── DRE Comparativo Anual ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">DRE Comparativo Mensal — {ano}</h2>
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-gray-50">
                    <th className="p-2 text-left font-semibold">Categoria</th>
                    {MESES_ABR.map(m => <th key={m} className="p-2 text-right font-semibold">{m}</th>)}
                    <th className="p-2 text-right font-semibold text-blue-700">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b bg-green-50/50">
                    <td colSpan={14} className="p-1.5 font-bold text-green-800 text-xs">RECEITAS</td>
                  </tr>
                  {CATEGORIAS_RECEITA.map((c, i) => {
                    const vals = MESES_ABR.map((_, mi) => {
                      const lancs = lancAno.filter((l: any) => l.mes === mi + 1);
                      return getVal(lancs, "RECEITA", c.cat, c.sub);
                    });
                    const total = vals.reduce((s, v) => s + v, 0);
                    return (
                      <tr key={i} className={`border-b ${c.sub ? "bg-gray-50/30 text-gray-500" : ""}`}>
                        <td className={`p-1.5 ${c.sub ? "pl-5" : "font-medium"}`}>{c.sub ? `└ ${c.sub}` : c.cat}</td>
                        {vals.map((v, mi) => (
                          <td key={mi} className="p-1.5 text-right text-green-700">{v > 0 ? `${(v/1000).toFixed(0)}k` : "—"}</td>
                        ))}
                        <td className="p-1.5 text-right font-bold text-green-700">{total > 0 ? fmt(total) : "—"}</td>
                      </tr>
                    );
                  })}
                  <tr className="border-b bg-red-50/50">
                    <td colSpan={14} className="p-1.5 font-bold text-red-800 text-xs">DESPESAS</td>
                  </tr>
                  {CATEGORIAS_DESPESA.map((c, i) => {
                    const vals = MESES_ABR.map((_, mi) => {
                      const lancs = lancAno.filter((l: any) => l.mes === mi + 1);
                      return getVal(lancs, "DESPESA", c.cat, c.sub);
                    });
                    const total = vals.reduce((s, v) => s + v, 0);
                    return (
                      <tr key={i} className="border-b">
                        <td className="p-1.5">{c.cat}</td>
                        {vals.map((v, mi) => (
                          <td key={mi} className="p-1.5 text-right text-red-700">{v > 0 ? `${(v/1000).toFixed(0)}k` : "—"}</td>
                        ))}
                        <td className="p-1.5 text-right font-bold text-red-700">{total > 0 ? fmt(total) : "—"}</td>
                      </tr>
                    );
                  })}
                  {/* Linha de lucro */}
                  <tr className="bg-blue-50 font-bold">
                    <td className="p-1.5 text-blue-800">Lucro</td>
                    {MESES_ABR.map((_, mi) => {
                      const lancs = lancAno.filter((l: any) => l.mes === mi + 1);
                      const rec = getVal(lancs, "RECEITA", "Comissões Total", null) - getVal(lancs, "RECEITA", "(-) Estornos", null);
                      const desp = CATEGORIAS_DESPESA.reduce((s, c) => s + getVal(lancs, "DESPESA", c.cat, c.sub), 0);
                      const luc = rec - desp;
                      return <td key={mi} className={`p-1.5 text-right ${luc >= 0 ? "text-blue-700" : "text-red-700"}`}>{luc !== 0 ? `${(luc/1000).toFixed(0)}k` : "—"}</td>;
                    })}
                    <td className="p-1.5 text-right text-blue-800">{fmt(lucroAno)}</td>
                  </tr>
                  {/* Linha de meta */}
                  <tr className="bg-yellow-50">
                    <td className="p-1.5 text-yellow-800 font-medium">Meta Receita</td>
                    {MESES_ABR.map((_, mi) => {
                      const meta = metas?.find((m: any) => m.mes === mi + 1);
                      const v = meta ? parseFloat(meta.metaReceita) : 0;
                      return <td key={mi} className="p-1.5 text-right text-yellow-700">{v > 0 ? `${(v/1000).toFixed(0)}k` : "—"}</td>;
                    })}
                    <td className="p-1.5 text-right text-yellow-800 font-bold">
                      {fmt(metas?.filter((m: any) => m.mes > 0).reduce((s: number, m: any) => s + parseFloat(m.metaReceita || "0"), 0) ?? 0)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>

        {/* ── Gastos por categoria + gráfico pizza ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Gastos por Categoria — {MESES[mes-1]}</h2>
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50">
                      <th className="p-3 text-left font-medium">Categoria</th>
                      <th className="p-3 text-right font-medium">Valor</th>
                      <th className="p-3 text-right font-medium">% Despesa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gastosCat.map((c, i) => (
                      <tr key={i} className="border-b hover:bg-gray-50">
                        <td className="p-3 flex items-center gap-2">
                          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: CORES[i % CORES.length] }} />
                          {c.nome}
                        </td>
                        <td className="p-3 text-right font-mono text-red-700">{fmt(c.valor)}</td>
                        <td className="p-3 text-right text-gray-500">{despesaMes > 0 ? fmtPct((c.valor/despesaMes)*100) : "—"}</td>
                      </tr>
                    ))}
                    {gastosCat.length === 0 && (
                      <tr><td colSpan={3} className="p-6 text-center text-gray-400">Sem despesas no DRE deste mês</td></tr>
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 flex items-center justify-center">
                {gastosCat.length > 0 ? (
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie data={gastosCat} dataKey="valor" nameKey="nome" cx="50%" cy="50%" outerRadius={90} label={({ nome, percent }) => `${nome.split(" ")[0]} ${(percent*100).toFixed(0)}%`} labelLine={false}>
                        {gastosCat.map((_, i) => <Cell key={i} fill={CORES[i % CORES.length]} />)}
                      </Pie>
                      <Tooltip formatter={(v: any) => fmt(Number(v))} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="text-gray-400 text-sm py-8">Sem dados</div>
                )}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* ── Carteira x Angariação ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Carteira x Angariação — {ano}</h2>
          <Card>
            <CardContent className="pt-4">
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={graficoCarteira} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `${(v/1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => fmt(Number(v))} />
                  <Legend />
                  <Bar dataKey="Carteira" fill="#8b5cf6" radius={[3,3,0,0]} />
                  <Bar dataKey="Angariação" fill="#f59e0b" radius={[3,3,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        {/* ── Contas a Pagar por categoria ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Contas a Pagar — {MESES[mes-1]}</h2>
          <div className="grid md:grid-cols-3 gap-3 mb-3">
            <div className="bg-green-50 rounded-xl p-4 text-center">
              <div className="text-xs text-green-600 font-semibold mb-1">Total Pago</div>
              <div className="text-xl font-bold text-green-700">{fmt(totalPago)}</div>
            </div>
            <div className="bg-yellow-50 rounded-xl p-4 text-center">
              <div className="text-xs text-yellow-600 font-semibold mb-1">Pendente</div>
              <div className="text-xl font-bold text-yellow-700">{fmt(totalPendente)}</div>
            </div>
            <div className="bg-blue-50 rounded-xl p-4 text-center">
              <div className="text-xs text-blue-600 font-semibold mb-1">Total Lançamentos</div>
              <div className="text-xl font-bold text-blue-700">{contasMes?.length ?? 0}</div>
            </div>
          </div>
          {contasPorCat.length > 0 && (
            <Card>
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50">
                      <th className="p-3 text-left font-medium">Categoria</th>
                      <th className="p-3 text-right font-medium text-green-700">Pago</th>
                      <th className="p-3 text-right font-medium text-yellow-700">Pendente</th>
                      <th className="p-3 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contasPorCat.map((c, i) => (
                      <tr key={i} className="border-b hover:bg-gray-50">
                        <td className="p-3">{c.cat}</td>
                        <td className="p-3 text-right font-mono text-green-700">{c.pago > 0 ? fmt(c.pago) : "—"}</td>
                        <td className="p-3 text-right font-mono text-yellow-700">{c.pendente > 0 ? fmt(c.pendente) : "—"}</td>
                        <td className="p-3 text-right font-mono font-medium">{fmt(c.pago + c.pendente)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </section>

        {/* ── Movimentação Real (Contas + Extrato) ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Movimentação Real — {MESES[mes-1]}</h2>
          {(() => {
            const extratoSaidasReal = (lancamentosExtrato as any[])
              .filter((l: any) => l.tipo === "Saída")
              .reduce((s: number, l: any) => s + parseFloat(l.valor ?? "0"), 0);
            const totalSaidas = totalPago;
            const totalEntradas = receitaMes;
            const saldo = totalEntradas - totalSaidas;
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="bg-green-50 rounded-xl p-4 text-center">
                    <div className="text-xs text-green-600 font-semibold mb-1">Total Entradas</div>
                    <div className="text-lg font-bold text-green-700">{fmt(totalEntradas)}</div>
                    <div className="text-xs text-gray-400 mt-1">DRE — Comissões do mês</div>
                  </div>
                  <div className="bg-red-50 rounded-xl p-4 text-center">
                    <div className="text-xs text-red-600 font-semibold mb-1">Total Saídas</div>
                    <div className="text-lg font-bold text-red-700">{fmt(totalSaidas)}</div>
                    <div className="text-xs text-gray-400 mt-1">Contas a Pagar</div>
                  </div>
                  <div className={`rounded-xl p-4 text-center ${saldo >= 0 ? "bg-blue-50" : "bg-orange-50"}`}>
                    <div className={`text-xs font-semibold mb-1 ${saldo >= 0 ? "text-blue-600" : "text-orange-600"}`}>Saldo</div>
                    <div className={`text-lg font-bold ${saldo >= 0 ? "text-blue-700" : "text-red-700"}`}>{fmt(saldo)}</div>
                  </div>
                  <div className="bg-gray-50 rounded-xl p-4 text-center">
                    <div className="text-xs text-gray-600 font-semibold mb-1">Extrato Bancário</div>
                    {extratoMes ? (
                      <>
                        <div className="text-sm font-bold text-gray-700">{extratoMes.totalLancamentos} lançamentos</div>
                        <Badge className={`text-xs mt-1 ${extratoMes.confirmado ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-700"}`}>
                          {extratoMes.confirmado ? "Confirmado" : "Pendente"}
                        </Badge>
                      </>
                    ) : <div className="text-xs text-gray-400 mt-2">Não importado</div>}
                  </div>
                </div>
              </div>
            );
          })()}
        </section>

        {/* ── Comissões por Corretor ── */}
        {resumoCorretores && resumoCorretores.length > 0 && (
          <section className="print:break-inside-avoid">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Comissões por Corretor — {MESES[mes-1]}</h2>
            <Card>
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50">
                      <th className="p-3 text-left font-medium">Corretor</th>
                      <th className="p-3 text-right font-medium">Recebido</th>
                      <th className="p-3 text-right font-medium">Pendente</th>
                      <th className="p-3 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumoCorretores.map((c: any, i: number) => (
                      <tr key={i} className="border-b hover:bg-gray-50">
                        <td className="p-3 font-medium">{c.vendedor || c.nomeVendedor || "—"}</td>
                        <td className="p-3 text-right font-mono text-green-700">{fmt(parseFloat(c.recebido ?? c.totalRecebido ?? "0"))}</td>
                        <td className="p-3 text-right font-mono text-yellow-700">{fmt(parseFloat(c.pendente ?? c.totalPendente ?? "0"))}</td>
                        <td className="p-3 text-right font-mono font-bold">{fmt(parseFloat(c.total ?? "0"))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </section>
        )}

        {/* ── Inadimplência ── */}
        {metricasInadimpl && (
          <section className="print:break-inside-avoid">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Inadimplência — {MESES[mes-1]}</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-orange-50 rounded-xl p-4 text-center">
                <div className="text-xs text-orange-600 font-semibold mb-1">Total Clientes</div>
                <div className="text-xl font-bold text-orange-700">{metricasInadimpl.total ?? 0}</div>
              </div>
              <div className="bg-red-50 rounded-xl p-4 text-center">
                <div className="text-xs text-red-600 font-semibold mb-1">Valor Total</div>
                <div className="text-xl font-bold text-red-700">{fmt(parseFloat(metricasInadimpl.totalValor ?? "0"))}</div>
              </div>
              <div className="bg-yellow-50 rounded-xl p-4 text-center">
                <div className="text-xs text-yellow-600 font-semibold mb-1">Em Negociação</div>
                <div className="text-xl font-bold text-yellow-700">{metricasInadimpl.emContato ?? 0}</div>
              </div>
              <div className="bg-green-50 rounded-xl p-4 text-center">
                <div className="text-xs text-green-600 font-semibold mb-1">Resolvidos</div>
                <div className="text-xl font-bold text-green-700">{metricasInadimpl.pagos ?? 0}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
              <div className="bg-emerald-50 rounded-xl p-4 text-center">
                <div className="text-xs text-emerald-600 font-semibold mb-1">Valor Recuperado</div>
                <div className="text-xl font-bold text-emerald-700">{fmt(parseFloat(metricasInadimpl.valorRecuperado ?? "0"))}</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-4 text-center">
                <div className="text-xs text-slate-600 font-semibold mb-1">Boleto Enviado</div>
                <div className="text-xl font-bold text-slate-700">{metricasInadimpl.boleto ?? 0}</div>
              </div>
              <div className="bg-gray-50 rounded-xl p-4 text-center">
                <div className="text-xs text-gray-600 font-semibold mb-1">Desistiu</div>
                <div className="text-xl font-bold text-gray-700">{metricasInadimpl.desistiu ?? 0}</div>
              </div>
              <div className="bg-amber-50 rounded-xl p-4 text-center">
                <div className="text-xs text-amber-600 font-semibold mb-1">Sem Contato Ainda</div>
                <div className="text-xl font-bold text-amber-700">{metricasInadimpl.pendente ?? 0}</div>
              </div>
            </div>
          </section>
        )}

        {/* ── Projeções ── */}
        <section className="print:break-inside-avoid">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Metas — {ano}</h2>
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-gray-50">
                    <th className="p-3 text-left font-medium">Mês</th>
                    <th className="p-3 text-right font-medium">Meta Vendas</th>
                    <th className="p-3 text-right font-medium">Vendas Real</th>
                    <th className="p-3 text-right font-medium">% Vendas</th>
                    <th className="p-3 text-right font-medium">Meta Carteira</th>
                    <th className="p-3 text-right font-medium">Comissão Total (DRE)</th>
                    <th className="p-3 text-right font-medium">% Carteira</th>
                  </tr>
                </thead>
                <tbody>
                  {MESES.map((m, i) => {
                    const idx = i + 1;
                    const meta = metas?.find((mm: any) => mm.mes === idx);
                    if (!meta) return null;
                    const metaVendas = parseFloat(meta.metaReceita || "0");
                    const vendasReal = Number((resumoVendas as any[]).find((v: any) => Number(v.mes) === idx)?.faturamento || 0);
                    const pctVendas = metaVendas > 0 ? (vendasReal / metaVendas) * 100 : 0;
                    const lancs = lancAno.filter((l: any) => l.mes === idx);
                    const carteiraReal = getVal(lancs, "RECEITA", "Comissões Total", null);
                    const metaCarteira = parseFloat(meta.metaCarteira || "0");
                    const pctCarteira = metaCarteira > 0 ? (carteiraReal / metaCarteira) * 100 : 0;
                    return (
                      <tr key={i} className={`border-b ${idx === mes ? "bg-blue-50/50" : "hover:bg-gray-50"}`}>
                        <td className="p-3 font-medium">{m}</td>
                        <td className="p-3 text-right text-yellow-700">{metaVendas > 0 ? fmt(metaVendas) : "—"}</td>
                        <td className="p-3 text-right font-mono">{vendasReal > 0 ? fmt(vendasReal) : "—"}</td>
                        <td className="p-3 text-right">
                          {metaVendas > 0 && vendasReal > 0 ? (
                            <span className={`font-bold ${pctVendas >= 100 ? "text-green-700" : pctVendas >= 80 ? "text-yellow-700" : "text-red-700"}`}>{fmtPct(pctVendas)}</span>
                          ) : "—"}
                        </td>
                        <td className="p-3 text-right text-purple-700">{metaCarteira > 0 ? fmt(metaCarteira) : "—"}</td>
                        <td className="p-3 text-right font-mono">{carteiraReal > 0 ? fmt(carteiraReal) : "—"}</td>
                        <td className="p-3 text-right">
                          {metaCarteira > 0 && carteiraReal > 0 ? (
                            <span className={`font-bold ${pctCarteira >= 100 ? "text-green-700" : pctCarteira >= 80 ? "text-yellow-700" : "text-red-700"}`}>{fmtPct(pctCarteira)}</span>
                          ) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>

      </div>

      <style>{`
        @media print {
          nav, aside, button, .print\\:hidden { display: none !important; }
          body { background: white; }
          .print\\:break-inside-avoid { break-inside: avoid; }
        }
      `}</style>

      {/* ── Modais de detalhe ── */}
      <Dialog open={modal === "despesa-barcellos"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Despesa Barcellos — {MESES[mes-1]}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <thead><tr className="border-b bg-gray-50"><th className="p-2 text-left">Categoria</th><th className="p-2 text-right text-green-700">Pago</th><th className="p-2 text-right text-yellow-700">Pendente</th><th className="p-2 text-right">Total</th></tr></thead>
            <tbody>
              {contasPorCat.filter(c => !["ELISIA","ANDERSON","NAYARA","BARCELLOS"].includes(c.cat)).map((c, i) => (
                <tr key={i} className="border-b"><td className="p-2">{c.cat}</td><td className="p-2 text-right font-mono text-green-700">{c.pago > 0 ? fmt(c.pago) : "—"}</td><td className="p-2 text-right font-mono text-yellow-700">{c.pendente > 0 ? fmt(c.pendente) : "—"}</td><td className="p-2 text-right font-mono font-bold">{fmt(c.pago + c.pendente)}</td></tr>
              ))}
              <tr className="bg-red-50 font-bold"><td className="p-2 text-red-800">Total</td><td className="p-2 text-right font-mono text-green-700">{fmt(despesaBarcellos)}</td><td className="p-2 text-right font-mono text-yellow-700">{fmt(totalPendente)}</td><td className="p-2 text-right font-mono text-red-800">{fmt(despesaBarcellos + totalPendente)}</td></tr>
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "lucro"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Lucro Líquido — {MESES[mes-1]}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b"><td className="p-2 text-gray-600">Receita Bruta</td><td className="p-2 text-right font-mono font-bold text-green-700">{fmt(receitaMes)}</td></tr>
              <tr className="border-b"><td className="p-2 text-gray-600">Despesa Barcellos</td><td className="p-2 text-right font-mono font-bold text-red-700">− {fmt(despesaBarcellos)}</td></tr>
              <tr className="border-b"><td className="p-2 text-gray-600">Distribuição Sócios</td><td className="p-2 text-right font-mono text-purple-700">− {fmt(totalDistribuicao)}</td></tr>
              <tr className="bg-blue-50 font-bold"><td className="p-2 text-blue-800">Lucro Líquido</td><td className={`p-2 text-right font-mono text-xl ${lucroMes >= 0 ? "text-blue-700" : "text-red-700"}`}>{fmt(lucroMes)}</td></tr>
              <tr><td className="p-2 text-xs text-gray-400" colSpan={2}>Margem: {fmtPct(margemMes)}</td></tr>
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "despesas-pagas"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Contas a Pagar — {MESES[mes-1]}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <thead><tr className="border-b bg-gray-50"><th className="p-2 text-left">Categoria</th><th className="p-2 text-right text-green-700">Pago</th><th className="p-2 text-right text-yellow-700">Pendente</th><th className="p-2 text-right">Total</th></tr></thead>
            <tbody>
              {contasPorCat.map((c, i) => (
                <tr key={i} className="border-b"><td className="p-2">{c.cat}</td><td className="p-2 text-right font-mono text-green-700">{c.pago > 0 ? fmt(c.pago) : "—"}</td><td className="p-2 text-right font-mono text-yellow-700">{c.pendente > 0 ? fmt(c.pendente) : "—"}</td><td className="p-2 text-right font-mono font-bold">{fmt(c.pago + c.pendente)}</td></tr>
              ))}
              <tr className="bg-cyan-50 font-bold"><td className="p-2 text-cyan-800">Total</td><td className="p-2 text-right font-mono text-green-700">{fmt(totalPago)}</td><td className="p-2 text-right font-mono text-yellow-700">{fmt(totalPendente)}</td><td className="p-2 text-right font-mono text-cyan-800">{fmt(totalPago + totalPendente)}</td></tr>
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "pendentes"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Pendentes a Pagar — {MESES[mes-1]}</DialogTitle></DialogHeader>
          {totalPendente === 0 ? (
            <p className="text-center text-gray-400 py-6">Nenhuma conta pendente</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="border-b bg-gray-50"><th className="p-2 text-left">Categoria</th><th className="p-2 text-right text-yellow-700">Pendente</th></tr></thead>
              <tbody>
                {contasPorCat.filter(c => c.pendente > 0).map((c, i) => (
                  <tr key={i} className="border-b"><td className="p-2">{c.cat}</td><td className="p-2 text-right font-mono text-yellow-700">{fmt(c.pendente)}</td></tr>
                ))}
                <tr className="bg-yellow-50 font-bold"><td className="p-2 text-yellow-800">Total Pendente</td><td className="p-2 text-right font-mono text-yellow-800">{fmt(totalPendente)}</td></tr>
              </tbody>
            </table>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "receita"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Receita Bruta — {MESES[mes-1]}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b"><td className="p-2 text-gray-600">Comissões Carteira</td><td className="p-2 text-right font-mono text-green-700">{fmt(getVal(lancMes, "RECEITA", "Comissões Total", "Carteira"))}</td></tr>
              <tr className="border-b"><td className="p-2 text-gray-600">Comissões Angariação</td><td className="p-2 text-right font-mono text-green-700">{fmt(getVal(lancMes, "RECEITA", "Comissões Total", "Angariação"))}</td></tr>
              <tr className="border-b"><td className="p-2 text-gray-600">(-) Estornos</td><td className="p-2 text-right font-mono text-red-600">− {fmt(estornosMes)}</td></tr>
              <tr className="bg-green-50 font-bold"><td className="p-2 text-green-800">Receita Bruta</td><td className="p-2 text-right font-mono text-green-800 text-lg">{fmt(receitaMes)}</td></tr>
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "receita-acumulada"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Receita Acumulada — {ano}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <thead><tr className="border-b bg-gray-50"><th className="p-2 text-left">Mês</th><th className="p-2 text-right text-green-700">Receita</th><th className="p-2 text-right text-red-700">Despesa</th><th className="p-2 text-right text-blue-700">Lucro</th></tr></thead>
            <tbody>
              {MESES_ABR.map((m, i) => {
                const lancs = lancAno.filter((l: any) => l.mes === i + 1);
                const rec = getVal(lancs, "RECEITA", "Comissões Total", null);
                const desp = CATEGORIAS_DESPESA.reduce((s, c) => s + getVal(lancs, "DESPESA", c.cat, c.sub), 0);
                const luc = rec - desp;
                if (rec === 0 && desp === 0) return null;
                return (
                  <tr key={i} className="border-b">
                    <td className="p-2">{m}</td>
                    <td className="p-2 text-right font-mono text-green-700">{rec > 0 ? fmt(rec) : "—"}</td>
                    <td className="p-2 text-right font-mono text-red-700">{desp > 0 ? fmt(desp) : "—"}</td>
                    <td className={`p-2 text-right font-mono font-bold ${luc >= 0 ? "text-blue-700" : "text-red-700"}`}>{rec > 0 || desp > 0 ? fmt(luc) : "—"}</td>
                  </tr>
                );
              })}
              <tr className="bg-green-50 font-bold"><td className="p-2 text-green-800">Total</td><td className="p-2 text-right font-mono text-green-800">{fmt(receitaAno)}</td><td className="p-2 text-right font-mono text-red-700">{fmt(despesaAno)}</td><td className={`p-2 text-right font-mono ${lucroAno >= 0 ? "text-blue-800" : "text-red-800"}`}>{fmt(lucroAno)}</td></tr>
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

      <Dialog open={modal === "lucro-acumulado"} onOpenChange={() => setModal(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Lucro Acumulado — {ano}</DialogTitle></DialogHeader>
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b"><td className="p-2 text-gray-600">Receita Acumulada</td><td className="p-2 text-right font-mono font-bold text-green-700">{fmt(receitaAno)}</td></tr>
              <tr className="border-b"><td className="p-2 text-gray-600">Despesas Acumuladas</td><td className="p-2 text-right font-mono font-bold text-red-700">− {fmt(despesaAno)}</td></tr>
              <tr className="bg-blue-50 font-bold"><td className="p-2 text-blue-800">Lucro Acumulado</td><td className={`p-2 text-right font-mono text-xl ${lucroAno >= 0 ? "text-blue-700" : "text-red-700"}`}>{fmt(lucroAno)}</td></tr>
              {receitaAno > 0 && <tr><td className="p-2 text-xs text-gray-400" colSpan={2}>Margem: {fmtPct((lucroAno / receitaAno) * 100)}</td></tr>}
            </tbody>
          </table>
        </DialogContent>
      </Dialog>

    </AppLayout>
  );
}
