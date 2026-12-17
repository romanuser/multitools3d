"use client";

import { useState } from "react";
import { ReceiptView } from "./receipt-view";
import { ThermalReceipt } from "./thermal-receipt";

type ReceiptItem = { description: string; quantity: number; unitPrice?: number; total?: number };

// ---------------------------------------------------------------------
// Deixa a pessoa escolher entre o recibo "bonito" (com logo, pensado pra
// imprimir em folha A4) e o recibo "cupom" (estilo impressora térmica,
// mais rápido de conferir). Os dois mostram os mesmos dados — só muda o
// visual. A escolha é lembrada no navegador, pra não perguntar de novo.
// ---------------------------------------------------------------------
export function ReceiptSwitcher({
  orderId,
  storeName,
  customerName,
  customerEmail,
  items,
  total,
  shippingLabel,
  shippingPrice,
  createdAt,
  status,
  productionMinutes,
  shippingDays,
  isPickup,
  paymentTransactionNsu,
  paymentInvoiceSlug,
  number,
  statusLabel,
  extraLines,
  customerPhone,
  customerDocument,
  notes,
  hideBack,
  thermalTitle = "Comprovante de venda",
  thermalFooter,
  totalLabel,
  balanceDue,
  paymentLines,
  customerAddress,
}: {
  orderId: string;
  storeName: string;
  customerName: string | null;
  customerEmail: string | null;
  items: ReceiptItem[];
  total: number;
  shippingLabel?: string | null;
  shippingPrice?: number | null;
  createdAt: string;
  status: string;
  productionMinutes?: number | null;
  shippingDays?: number | null;
  isPickup?: boolean | null;
  paymentTransactionNsu?: string | null;
  paymentInvoiceSlug?: string | null;
  number?: string;
  statusLabel?: string;
  extraLines?: { label: string; value: number }[];
  customerPhone?: string | null;
  customerDocument?: string | null;
  notes?: string | null;
  hideBack?: boolean;
  thermalTitle?: string;
  thermalFooter?: string;
  totalLabel?: string;
  balanceDue?: number;
  paymentLines?: string[];
  customerAddress?: string | null;
}) {
  const [format, setFormat] = useState<"bonito" | "cupom">(() => {
    if (typeof window === "undefined") return "bonito";
    return localStorage.getItem("mf3d-receipt-format") === "cupom" ? "cupom" : "bonito";
  });

  function choose(f: "bonito" | "cupom") {
    setFormat(f);
    try {
      localStorage.setItem("mf3d-receipt-format", f);
    } catch {
      // sem problema se não conseguir salvar a preferência
    }
  }

  const thermalLines: { label: string; qty?: number; value?: number }[] = items.map((item) => ({
    label: item.description,
    qty: item.quantity,
    value: item.total ?? (item.unitPrice ? item.unitPrice * item.quantity : undefined),
  }));
  for (const line of extraLines ?? []) thermalLines.push({ label: line.label, value: line.value });
  if (shippingLabel) thermalLines.push({ label: `Frete · ${shippingLabel}`, value: shippingPrice || 0 });

  return (
    <div>
      <div className="flex justify-center gap-2 mb-5 print:hidden">
        <button
          type="button"
          onClick={() => choose("bonito")}
          className={`text-xs rounded-full px-3.5 py-1.5 border transition-colors ${
            format === "bonito" ? "bg-amber text-on-accent border-amber" : "border-line text-ink-muted"
          }`}
        >
          Recibo
        </button>
        <button
          type="button"
          onClick={() => choose("cupom")}
          className={`text-xs rounded-full px-3.5 py-1.5 border transition-colors ${
            format === "cupom" ? "bg-amber text-on-accent border-amber" : "border-line text-ink-muted"
          }`}
        >
          Cupom
        </button>
      </div>

      {format === "bonito" ? (
        <ReceiptView
          orderId={orderId}
          storeName={storeName}
          customerName={customerName}
          customerEmail={customerEmail}
          items={items}
          total={total}
          shippingLabel={shippingLabel}
          shippingPrice={shippingPrice}
          createdAt={createdAt}
          status={status}
          productionMinutes={productionMinutes}
          shippingDays={shippingDays}
          isPickup={isPickup}
          paymentTransactionNsu={paymentTransactionNsu}
          paymentInvoiceSlug={paymentInvoiceSlug}
          number={number}
          statusLabel={statusLabel}
          extraLines={extraLines}
          customerPhone={customerPhone}
          customerDocument={customerDocument}
          notes={notes}
          hideBack={hideBack}
          customerAddress={customerAddress}
          totalLabel={totalLabel}
          balanceDue={balanceDue}
          paymentLines={paymentLines}
        />
      ) : (
        <ThermalReceipt
          storeName={storeName}
          title={number ? `${thermalTitle} ${number}` : thermalTitle}
          reference={[customerName || customerEmail, statusLabel && status ? `${statusLabel}: ${status}` : null]
            .filter(Boolean)
            .join(" · ") || undefined}
          date={new Date(createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
          lines={thermalLines}
          total={total}
          footerNote={thermalFooter}
        />
      )}
    </div>
  );
}
