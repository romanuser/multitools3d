import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { DirectSaleForm, type SaleProduct } from "./direct-sale-form";
import { readPricingParams } from "@/lib/quotes/calc";
import type { QuotePattern } from "@/lib/quotes/types";
import { PatternLibrary } from "../orcamentos/pattern-library";
import { podeEditar } from "@/lib/sales/edicao";
import { docNumberLabel, type DirectSaleInput, type StoredSaleItem } from "@/lib/sales/types";

export default async function VendaDiretaPage({
  searchParams,
}: {
  searchParams: Promise<{ editar?: string; orcamento?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: products }, { data: filaments }, { data: printers }, { data: account }] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, name, price, category, available_colors, print_printer_id, print_filament_id, print_weight_g, print_time_min, color_filament_material, color_filament_grams"
      )
      .eq("account_id", user.id)
      .order("name", { ascending: true }),
    supabase.from("filament_stock").select("id, material, color, cost_per_kg, brand, numero, status, current_grams").eq("account_id", user.id),
    supabase.from("printers").select("id, name").eq("account_id", user.id),
    supabase.from("accounts").select("infinitepay_handle, pricing_params").eq("id", user.id).maybeSingle(),
  ]);
  const { data: patterns } = await supabase
    .from("quote_patterns")
    .select("id, name, dimensions, weight, production_time, notes, accessories, active")
    .eq("account_id", user.id)
    .order("created_at", { ascending: true });

  // Edição de um orçamento ou de uma venda ainda não paga
  let editing: { saleId: string; number: string; fase: "orcamento" | "venda"; initial: DirectSaleInput } | undefined;
  let editBlocked: string | null = null;
  if (sp.editar) {
    const { data: sale } = await supabase
      .from("direct_sales")
      .select("id, sale_number, fase, payment_method, customer_name, customer_phone, customer_document, customer_email, customer_address, items, discount, notes, rascunho")
      .eq("id", sp.editar)
      .eq("account_id", user.id)
      .maybeSingle();
    if (!sale) editBlocked = "Venda não encontrada.";
    else {
      const info = await podeEditar(supabase, sale);
      if (!info.editable) editBlocked = info.reason ?? "Essa venda não pode mais ser editada.";
      else {
        // vendas antigas não têm rascunho: remonta a partir dos itens gravados
        const initial: DirectSaleInput =
          (sale.rascunho as DirectSaleInput | null) ?? {
            customer: {
              name: sale.customer_name ?? "",
              phone: sale.customer_phone ?? "",
              document: sale.customer_document ?? "",
              email: sale.customer_email ?? "",
              address: sale.customer_address ?? "",
            },
            items: ((sale.items ?? []) as StoredSaleItem[]).map((i) => ({
              kind: i.productId ? "catalog" : "manual",
              productId: i.productId ?? null,
              description: i.color && i.description.endsWith(` (${i.color})`) ? i.description.slice(0, -(i.color.length + 3)) : i.description,
              color: i.color ?? null,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              unitCost: i.unitCost ?? 0,
              grams: i.grams ?? 0,
              timeMin: i.timeMin ?? null,
            })),
            discount: Number(sale.discount ?? 0),
            paymentMethod: sale.payment_method,
            notes: sale.notes ?? "",
            sendToQueue: false,
            manualPrinterId: null,
          };
        editing = {
          saleId: sale.id,
          number: docNumberLabel(sale.fase, sale.sale_number),
          fase: sale.fase === "orcamento" ? "orcamento" : "venda",
          initial,
        };
      }
    }
  }

  // Receitas detalhadas (vários filamentos e multipartes) pra estimar o custo.
  const productIds = (products ?? []).map((p) => p.id);
  const [{ data: filamentRows }, { data: partRows }] = productIds.length
    ? await Promise.all([
        supabase.from("product_filaments").select("product_id, filament_stock_id, grams").in("product_id", productIds),
        supabase
          .from("product_parts")
          .select("product_id, filament_stock_id, color_material, grams, print_time_min")
          .in("product_id", productIds),
      ])
    : [{ data: [] }, { data: [] }];

  type FilamentRow = { product_id: string; filament_stock_id: string; grams: number };
  type PartRow = {
    product_id: string;
    filament_stock_id: string | null;
    color_material: string | null;
    grams: number | null;
    print_time_min: number | null;
  };

  const saleProducts: SaleProduct[] = (products ?? []).map((p) => ({
    ...p,
    available_colors: p.available_colors ?? [],
    filament_rows: ((filamentRows ?? []) as FilamentRow[]).filter((r) => r.product_id === p.id),
    parts: ((partRows ?? []) as PartRow[]).filter((r) => r.product_id === p.id),
  }));

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="max-w-5xl mx-auto">
        <Link href="/dashboard" className="text-sm text-ink-muted hover:text-ink">
          ← Painel
        </Link>
        <div className="flex items-start justify-between gap-4 flex-wrap mt-4 mb-8">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-ink mb-1">
              {editing ? `Editar ${editing.number}` : "Venda direta"}
            </h1>
            <p className="text-sm text-ink-muted max-w-xl">
              Venda no balcão, no WhatsApp ou na feira — ou mande um <strong className="text-ink">orçamento</strong>{" "}
              por link e PDF: quando o cliente aprovar, vira venda, vai pra fila e aparece o pagamento.
            </p>
          </div>
          <Link
            href="/dashboard/comprovantes?origem=venda"
            className="text-sm text-amber border border-amber/40 rounded-full px-4 py-2 hover:bg-amber-soft transition-colors whitespace-nowrap"
          >
            Vendas registradas →
          </Link>
        </div>

        {editBlocked && (
          <p className="mb-6 text-sm rounded-xl border border-warn/30 bg-warn/10 p-3 text-warn">
            {editBlocked} Abaixo você pode registrar uma venda nova.
          </p>
        )}
        <DirectSaleForm
          key={editing?.saleId ?? (sp.orcamento ? "orc" : "nova")}
          editing={editing}
          startAsQuote={!!sp.orcamento}
          patterns={(patterns ?? []) as QuotePattern[]}
          products={saleProducts}
          filaments={filaments ?? []}
          printers={printers ?? []}
          hasInfinitepay={!!account?.infinitepay_handle}
          pricingParams={readPricingParams(account?.pricing_params)}
        />

        {!editing && (
          <details className="mt-10 border border-line rounded-2xl p-5 group">
            <summary className="cursor-pointer font-display text-lg text-ink list-none flex justify-between items-center">
              Padrões salvos
              <span className="text-xs text-ink-muted font-sans group-open:hidden">
                {(patterns ?? []).length} · peças que você orça sempre (aparecem em &quot;Adicionar&quot;)
              </span>
            </summary>
            <div className="mt-5">
              <PatternLibrary patterns={(patterns ?? []) as QuotePattern[]} />
            </div>
          </details>
        )}
      </div>
    </main>
  );
}
