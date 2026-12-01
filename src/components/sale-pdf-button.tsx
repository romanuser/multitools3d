"use client";

import { useState } from "react";

const money = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type SalePdfData = {
  kind: "orcamento" | "venda";
  number: string;
  date: string; // dd/mm/aaaa
  validade?: string | null; // dd/mm/aaaa
  company: { name: string; logoUrl?: string | null; phone?: string | null };
  customer: { name: string; phone?: string | null; email?: string | null; document?: string | null };
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: number;
  discount: number;
  total: number;
  notes?: string | null;
  publicUrl: string;
  paymentInfo?: string | null;
};

// PDF limpo pro cliente (custos e margem não aparecem). Mesmo visual do antigo Orçamentos.
export function SalePdfButton({ data, className }: { data: SalePdfData; className?: string }) {
  const [busy, setBusy] = useState(false);

  async function gerar() {
    setBusy(true);
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();
      const orc = data.kind === "orcamento";
      let logoOk = false;
      if (data.company.logoUrl) {
        try {
          const blob = await (await fetch(data.company.logoUrl)).blob();
          const dataUrl = await new Promise<string>((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.readAsDataURL(blob);
          });
          doc.addImage(dataUrl, "PNG", 15, 12, 22, 22);
          logoOk = true;
        } catch {
          // sem logo
        }
      }
      doc.setTextColor(35, 38, 43);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text(data.company.name, logoOk ? 42 : 15, 20);
      if (data.company.phone) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(90, 105, 125);
        doc.text(data.company.phone, logoOk ? 42 : 15, 26);
      }

      doc.setTextColor(25, 40, 65);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.text(orc ? "ORÇAMENTO" : "COMPROVANTE", 195, 19, { align: "right" });
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(90, 105, 125);
      doc.text(data.number, 195, 26, { align: "right" });
      doc.text(data.date, 195, 31, { align: "right" });

      doc.setDrawColor(226, 134, 31);
      doc.setLineWidth(1);
      doc.line(15, 39, 195, 39);

      doc.setTextColor(20, 30, 45);
      doc.setFontSize(11);
      doc.setFont("helvetica", "bold");
      doc.text("Cliente", 15, 49);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      const cl = [data.customer.name, data.customer.document, data.customer.phone, data.customer.email].filter(Boolean) as string[];
      cl.forEach((l, i) => doc.text(l, 15, 57 + i * 6));

      let y = 57 + Math.max(1, cl.length) * 6 + 8;
      const header = () => {
        doc.setFillColor(247, 244, 238);
        doc.roundedRect(15, y, 180, 11, 2, 2, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(20, 30, 45);
        doc.text("Descrição", 19, y + 7);
        doc.text("Qtd.", 137, y + 7);
        doc.text("Valor unit.", 153, y + 7);
        doc.text("Total", 190, y + 7, { align: "right" });
        y += 18;
        doc.setFont("helvetica", "normal");
      };
      header();
      for (const it of data.items) {
        const lines = doc.splitTextToSize(it.description, 112) as string[];
        const h = Math.max(9, lines.length * 5.5 + 3.5);
        if (y + h > 260) {
          doc.addPage();
          y = 20;
          header();
        }
        doc.text(lines, 19, y);
        doc.text(String(it.quantity), 140, y);
        doc.text(money(it.unitPrice), 153, y);
        doc.text(money(it.total), 190, y, { align: "right" });
        y += h;
      }
      doc.setDrawColor(230, 224, 212);
      doc.setLineWidth(0.5);
      doc.line(15, y - 3, 195, y - 3);
      y += 5;
      if (y > 240) {
        doc.addPage();
        y = 25;
      }
      if (data.discount > 0) {
        doc.setFontSize(10);
        doc.text("Subtotal", 150, y, { align: "right" });
        doc.text(money(data.subtotal), 190, y, { align: "right" });
        y += 6;
        doc.text("Desconto", 150, y, { align: "right" });
        doc.text(`− ${money(data.discount)}`, 190, y, { align: "right" });
        y += 10;
      }
      doc.setFillColor(226, 134, 31);
      doc.roundedRect(112, y - 7, 83, 18, 2, 2, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text(orc ? "TOTAL DO ORÇAMENTO" : "TOTAL", 117, y + 1);
      doc.setFontSize(14);
      doc.text(money(data.total), 190, y + 2, { align: "right" });
      y += 23;

      doc.setTextColor(20, 30, 45);
      doc.setFontSize(10);
      if (orc && data.validade) {
        doc.setFont("helvetica", "bold");
        doc.text(`Válido até ${data.validade}`, 15, y);
        y += 6;
      }
      if (data.paymentInfo) {
        doc.setFont("helvetica", "normal");
        doc.text(data.paymentInfo, 15, y);
        y += 6;
      }
      if (data.notes?.trim()) {
        y += 3;
        doc.setFont("helvetica", "bold");
        doc.text("Observações", 15, y);
        doc.setFont("helvetica", "normal");
        const nl = doc.splitTextToSize(data.notes, 175) as string[];
        doc.text(nl, 15, y + 7);
        y += 7 + nl.length * 5;
      }
      y += 6;
      doc.setFontSize(9);
      doc.setTextColor(90, 105, 125);
      doc.text(orc ? "Pra aprovar, abra o link:" : "Comprovante online:", 15, y);
      doc.setTextColor(200, 110, 20);
      doc.textWithLink(data.publicUrl, 15, y + 5, { url: data.publicUrl });

      doc.setFontSize(8);
      doc.setTextColor(116, 108, 94);
      doc.text(data.company.name, 105, 287, { align: "center" });
      doc.save(`${data.number}.pdf`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={gerar}
      disabled={busy}
      className={className ?? "rounded-full border border-line px-4 py-2 text-sm text-ink hover:bg-surface-raised transition-colors disabled:opacity-50"}
    >
      {busy ? "Gerando PDF…" : "Baixar PDF"}
    </button>
  );
}
