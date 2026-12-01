"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createPrintJobsForOrder } from "@/lib/store/print-integration";
import { createGenericPaymentLink } from "@/lib/store/infinitepay";
import { podeEditar } from "./edicao";
import {
  PAYMENT_LINK,
  PAYMENT_METHODS,
  isPendingMethod,
  saleNumberLabel,
  type DirectSaleInput,
  type SaleItemInput,
  type StoredSaleItem,
} from "./types";

const round2 = (v: number) => Math.round(v * 100) / 100;
type Db = Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createAdminClient>;

function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") +
    "-" +
    Math.random().toString(36).slice(2, 6)
  );
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const inDays = (n: number) => isoDate(new Date(Date.now() + n * 86400000));

function revalidateSales() {
  for (const p of ["/dashboard/fila", "/dashboard/comprovantes", "/dashboard/painel", "/dashboard/loja", "/dashboard/financeiro/receber", "/dashboard/vendas"])
    revalidatePath(p);
}

// ---------------------------------------------------------------------
// Validação e montagem dos itens (comum a venda, orçamento e edição)
// ---------------------------------------------------------------------
function validate(input: DirectSaleInput) {
  const name = input.customer.name.trim();
  const phone = input.customer.phone.replace(/\D/g, "");
  if (!name) return { error: "Informe o nome do cliente." };
  if (phone.length < 10) return { error: "Informe o WhatsApp do cliente com DDD." };
  if (!PAYMENT_METHODS.some((m) => m.value === input.paymentMethod)) return { error: "Escolha a forma de pagamento." };
  if (input.quote && !isPendingMethod(input.paymentMethod))
    return { error: "No orçamento, o pagamento é pelo link de cobrança ou a combinar (fica a receber)." };
  const items = input.items.filter((i) => i.description.trim());
  if (!items.length) return { error: "Adicione pelo menos um item." };
  for (const item of items) {
    if (!(item.quantity >= 1)) return { error: `Quantidade inválida em "${item.description}".` };
    if (!(item.unitPrice >= 0)) return { error: `Preço inválido em "${item.description}".` };
    if (item.kind === "manual" && item.saveAsProduct && !(item.unitPrice > 0))
      return { error: `Pra salvar "${item.description}" no catálogo, o preço precisa ser maior que zero.` };
  }
  return { name, phone, items };
}

function buildTotals(items: SaleItemInput[], discountIn: number) {
  const stored: StoredSaleItem[] = items.map((i) => ({
    productId: i.productId ?? null,
    description: i.color ? `${i.description.trim()} (${i.color})` : i.description.trim(),
    color: i.color ?? null,
    quantity: i.quantity,
    unitPrice: round2(i.unitPrice),
    total: round2(i.unitPrice * i.quantity),
    unitCost: round2(i.unitCost),
    grams: i.grams,
    timeMin: i.timeMin,
  }));
  const subtotal = round2(stored.reduce((sum, i) => sum + i.total, 0));
  const discount = round2(Math.min(Math.max(0, discountIn || 0), subtotal));
  const total = round2(subtotal - discount);
  const costEstimate = round2(stored.reduce((sum, i) => sum + (i.unitCost || 0) * i.quantity, 0));
  return { stored, subtotal, discount, total, costEstimate };
}

async function infinitepayHandleOf(db: Db, accountId: string) {
  const { data } = await db.from("accounts").select("infinitepay_handle").eq("id", accountId).maybeSingle();
  return (data?.infinitepay_handle as string | null) || null;
}

// Itens manuais marcados "salvar no catálogo" viram produto (oculto na loja). Muda os itens no lugar.
async function createProducts(db: Db, accountId: string, items: SaleItemInput[], printerId: string | null) {
  for (const item of items) {
    if (item.kind !== "manual" || !item.saveAsProduct || item.productId) continue;
    const { data: product, error } = await db
      .from("products")
      .insert({
        account_id: accountId,
        name: item.description.trim(),
        slug: slugify(item.description),
        description: null,
        price: round2(item.unitPrice),
        stock: null,
        active: false, // fica oculto na loja até você revisar foto e descrição
        print_printer_id: printerId,
        print_filament_id: item.filamentStockId || null,
        print_weight_g: item.grams > 0 ? item.grams : null,
        print_time_min: item.timeMin,
        available_colors: [],
        customizable: false,
        customization_price: 0,
      })
      .select("id")
      .single();
    if (error || !product) return { error: "Não consegui salvar o produto novo: " + (error?.message ?? "") };
    item.productId = product.id;
    item.kind = "catalog";
    item.saveAsProduct = false;
  }
  return {};
}

// ---------------------------------------------------------------------
// Efetiva a venda já gravada: conta a receber (fiado/link) + link de
// cobrança + fila de impressão. Roda na hora (venda) ou na aprovação
// do orçamento (pelo cliente, com o cliente admin).
// ---------------------------------------------------------------------
async function efetivar(
  db: Db,
  accountId: string,
  sale: { id: string; sale_number: number | null },
  input: DirectSaleInput,
  total: number,
  name: string
): Promise<{ error?: string; queued: number; notQueued: number }> {
  const pending = isPendingMethod(input.paymentMethod);
  const byLink = input.paymentMethod === PAYMENT_LINK;

  if (pending) {
    const downPayment = byLink ? 0 : round2(Math.min(Math.max(0, input.credit?.downPayment || 0), total));
    const remaining = round2(total - downPayment);
    const fullyPaid = remaining <= 0;
    const description = `Venda ${saleNumberLabel(sale.sale_number)} — ${name}`;

    const { data: receivable, error: recError } = await db
      .from("accounts_receivable")
      .insert({
        account_id: accountId,
        direct_sale_id: sale.id,
        description,
        total_amount: total,
        paid_amount: downPayment,
        due_date: input.credit!.dueDate,
        status: fullyPaid ? "pago" : downPayment > 0 ? "parcial" : "pendente",
        settled_at: fullyPaid ? new Date().toISOString() : null,
      })
      .select("id")
      .single();
    if (recError || !receivable)
      return { error: "Não consegui lançar em Contas a receber: " + (recError?.message ?? ""), queued: 0, notQueued: 0 };

    if (downPayment > 0) {
      const method = ["pix", "dinheiro", "debito", "credito", "outro"].includes(input.downPaymentMethod ?? "")
        ? input.downPaymentMethod!
        : "outro";
      await db.from("receivable_payments").insert({ receivable_id: receivable.id, account_id: accountId, amount: downPayment, method, source: "manual" });
    }

    if (byLink) {
      try {
        const handle = await infinitepayHandleOf(db, accountId);
        if (!handle) throw new Error("InfiniteTag não cadastrada");
        const url = await createGenericPaymentLink({ handle, description, amount: remaining, referenceId: receivable.id });
        await db.from("accounts_receivable").update({ payment_link_url: url }).eq("id", receivable.id);
      } catch (e) {
        await db.from("accounts_receivable").delete().eq("id", receivable.id);
        return {
          error: "A InfinitePay não gerou o link de cobrança agora" + (e instanceof Error && e.message ? ` (${e.message})` : "") + ".",
          queued: 0,
          notQueued: 0,
        };
      }
    }
  }

  // Fila de impressão
  let queued = 0;
  let notQueued = 0;
  if (input.sendToQueue) {
    const startedAt = new Date(Date.now() - 1000).toISOString();
    const items = input.items.filter((i) => i.description.trim());
    const catalogItems = items.filter((i) => i.productId);
    if (catalogItems.length) {
      await createPrintJobsForOrder(
        db as Awaited<ReturnType<typeof createClient>>,
        accountId,
        catalogItems.map((i) => ({ productId: i.productId!, description: i.description, quantity: i.quantity, color: i.color ?? null }))
      );
    }
    // Item manual (não salvo no catálogo): entra direto, se tiver impressora e filamento escolhidos.
    for (const item of items.filter((i) => !i.productId)) {
      if (!input.manualPrinterId || !item.filamentStockId || !(item.grams > 0)) continue;
      for (let n = 0; n < item.quantity; n++) {
        await db.from("print_jobs").insert({
          account_id: accountId,
          name: item.description.trim(),
          printer_id: input.manualPrinterId,
          filament_stock_id: item.filamentStockId,
          planned_grams: item.grams,
          estimated_time_min: item.timeMin,
          sell_price: round2(item.unitPrice),
          status: "fila",
        });
      }
    }
    const { count } = await db
      .from("print_jobs")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .gte("created_at", startedAt);
    queued = count ?? 0;
    notQueued = Math.max(0, items.reduce((sum, i) => sum + i.quantity, 0) - queued);
  }
  return { queued, notQueued };
}

// ---------------------------------------------------------------------
// Registra uma venda direta (balcão, WhatsApp, feira…) ou um orçamento.
//   venda    : grava e efetiva na hora (faturamento/contas a receber + fila)
//   orçamento: só grava (fase 'orcamento'); o cliente aprova pelo link
// ---------------------------------------------------------------------
export async function createDirectSale(
  input: DirectSaleInput
): Promise<{ error?: string; saleId?: string; queued?: number; notQueued?: number }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const v = validate(input);
  if ("error" in v) return { error: v.error };
  const { name, phone } = v;
  input.items = v.items;
  const quote = input.quote;
  const pending = isPendingMethod(input.paymentMethod);
  const byLink = input.paymentMethod === PAYMENT_LINK;
  if (!quote && pending && !/^\d{4}-\d{2}-\d{2}$/.test(input.credit?.dueDate ?? ""))
    return { error: byLink ? "Informe o prazo pra pagar." : "Informe a data de vencimento do fiado." };
  if (byLink && !(await infinitepayHandleOf(supabase, user.id)))
    return { error: "Pra enviar link de cobrança, cadastre sua InfiniteTag na Loja virtual. Ou use baixa manual." };

  // Venda: produtos novos já agora. Orçamento: só quando o cliente aprovar.
  if (!quote) {
    const r = await createProducts(supabase, user.id, input.items, input.manualPrinterId);
    if (r.error) return { error: r.error };
  }
  const t = buildTotals(input.items, input.discount);
  if (pending && !(t.total > 0)) return { error: "Venda sem valor não pode ficar a receber." };

  const { data: sale, error: saleError } = await supabase
    .from("direct_sales")
    .insert({
      account_id: user.id,
      customer_name: name,
      customer_phone: phone,
      customer_document: input.customer.document.trim() || null,
      customer_email: input.customer.email.trim() || null,
      customer_address: input.customer.address.trim() || null,
      items: t.stored,
      subtotal: t.subtotal,
      discount: t.discount,
      total: t.total,
      cost_estimate: t.costEstimate,
      payment_method: input.paymentMethod,
      notes: input.notes.trim() || null,
      fase: quote ? "orcamento" : "venda",
      validade: quote ? inDays(Math.max(1, Math.round(quote.validityDays || 7))) : null,
      rascunho: input,
    })
    .select("id, sale_number")
    .single();
  if (saleError || !sale) return { error: "Não consegui registrar: " + (saleError?.message ?? "") };

  if (quote) {
    revalidateSales();
    return { saleId: sale.id };
  }
  const r = await efetivar(supabase, user.id, sale, input, t.total, name);
  if (r.error) {
    await supabase.from("direct_sales").delete().eq("id", sale.id);   // sem a conta a receber/link o valor se perderia
    return { error: r.error + " Nada foi registrado — tente de novo ou use baixa manual." };
  }
  revalidateSales();
  return { saleId: sale.id, queued: r.queued, notQueued: r.notQueued };
}

// ---------------------------------------------------------------------
// Cliente aprova o orçamento pelo link público (sem login): vira venda.
// ---------------------------------------------------------------------
export async function aprovarOrcamento(token: string): Promise<{ error?: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return { error: "Link inválido." };
  const admin = createAdminClient();
  const { data: sale } = await admin
    .from("direct_sales")
    .select("id, account_id, sale_number, customer_name, total, fase, validade, rascunho")
    .eq("public_token", token)
    .maybeSingle();
  if (!sale) return { error: "Orçamento não encontrado." };
  if (sale.fase !== "orcamento") return {};                                   // já aprovado: segue o jogo
  if (sale.validade && sale.validade < isoDate(new Date())) return { error: "Esse orçamento venceu. Fale com a loja pra renovar." };
  const input = sale.rascunho as DirectSaleInput | null;
  if (!input) return { error: "Esse orçamento não pode ser aprovado pelo link. Fale com a loja." };

  // trava contra clique duplo: só um pedido muda a fase
  const { data: trava } = await admin
    .from("direct_sales")
    .update({ fase: "venda", aprovado_em: new Date().toISOString() })
    .eq("id", sale.id)
    .eq("fase", "orcamento")
    .select("id");
  if (!trava?.length) return {};

  const r0 = await createProducts(admin, sale.account_id, input.items, input.manualPrinterId);
  if (r0.error) {
    await admin.from("direct_sales").update({ fase: "orcamento", aprovado_em: null }).eq("id", sale.id);
    return { error: "Não consegui aprovar agora. Tente de novo em instantes." };
  }
  // guarda já os produtos criados, pra uma nova tentativa não duplicar
  await admin.from("direct_sales").update({ rascunho: input }).eq("id", sale.id);
  const days = Math.max(1, Math.round(input.quote?.payDays || 3));
  const efetivo: DirectSaleInput = { ...input, quote: undefined, credit: { dueDate: inDays(days), downPayment: 0 } };
  const r = await efetivar(admin, sale.account_id, sale, efetivo, Number(sale.total), sale.customer_name);
  if (r.error) {
    await admin.from("direct_sales").update({ fase: "orcamento", aprovado_em: null }).eq("id", sale.id);
    return { error: "Não consegui aprovar agora. Tente de novo em instantes." };
  }
  await admin
    .from("direct_sales")
    .update({ rascunho: efetivo, items: buildTotals(efetivo.items, Number(efetivo.discount)).stored })
    .eq("id", sale.id);
  revalidateSales();
  revalidatePath(`/comprovante/${token}`);
  return {};
}

// ---------------------------------------------------------------------
// Edição dos itens: orçamento sempre; venda só enquanto não foi paga
// (fiado/link sem nenhum recebimento). Venda paga na hora fica travada.
// ---------------------------------------------------------------------
export async function editDirectSale(saleId: string, input: DirectSaleInput): Promise<{ error?: string; saleId?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: sale } = await supabase
    .from("direct_sales")
    .select("id, sale_number, fase, payment_method, rascunho")
    .eq("id", saleId)
    .eq("account_id", user.id)
    .maybeSingle();
  if (!sale) return { error: "Venda não encontrada." };
  const info = await podeEditar(supabase, sale);
  if (!info.editable) return { error: info.reason };

  const orcamento = sale.fase === "orcamento";
  // Venda: a forma de pagamento não muda na edição (a conta a receber já existe).
  if (!orcamento) input.paymentMethod = sale.payment_method;
  if (orcamento && !input.quote) input.quote = (sale.rascunho as DirectSaleInput | null)?.quote ?? { validityDays: 7, payDays: 3 };
  if (!orcamento) input.quote = undefined;
  const v = validate(input);
  if ("error" in v) return { error: v.error };
  input.items = v.items;
  if (input.paymentMethod === PAYMENT_LINK && !(await infinitepayHandleOf(supabase, user.id)))
    return { error: "Pra link de cobrança, cadastre sua InfiniteTag na Loja virtual." };

  if (!orcamento) {
    const r = await createProducts(supabase, user.id, input.items, input.manualPrinterId);
    if (r.error) return { error: r.error };
  }
  const t = buildTotals(input.items, input.discount);
  if (!(t.total > 0) && isPendingMethod(input.paymentMethod)) return { error: "O total precisa ser maior que zero." };

  // Venda: atualiza a conta a receber e gera um link de cobrança novo, com o valor novo.
  if (!orcamento) {
    const { data: rec } = await supabase.from("accounts_receivable").select("id").eq("direct_sale_id", sale.id).maybeSingle();
    if (!rec) return { error: "Venda sem conta a receber." };
    const description = `Venda ${saleNumberLabel(sale.sale_number)} — ${v.name}`;
    let url: string | null = null;
    if (input.paymentMethod === PAYMENT_LINK) {
      try {
        url = await createGenericPaymentLink({ handle: (await infinitepayHandleOf(supabase, user.id))!, description, amount: t.total, referenceId: rec.id });
      } catch (e) {
        return { error: "A InfinitePay não gerou o link novo agora" + (e instanceof Error && e.message ? ` (${e.message})` : "") + ". Nada foi alterado." };
      }
    }
    const { error: recErr } = await supabase
      .from("accounts_receivable")
      .update({ total_amount: t.total, description, ...(url ? { payment_link_url: url } : {}) })
      .eq("id", rec.id);
    if (recErr) return { error: "Não consegui atualizar a conta a receber: " + recErr.message };
  }

  const { error } = await supabase
    .from("direct_sales")
    .update({
      customer_name: v.name,
      customer_phone: v.phone,
      customer_document: input.customer.document.trim() || null,
      customer_email: input.customer.email.trim() || null,
      customer_address: input.customer.address.trim() || null,
      items: t.stored,
      subtotal: t.subtotal,
      discount: t.discount,
      total: t.total,
      cost_estimate: t.costEstimate,
      payment_method: input.paymentMethod,
      notes: input.notes.trim() || null,
      rascunho: input,
      ...(orcamento ? { validade: inDays(Math.max(1, Math.round(input.quote?.validityDays || 7))) } : {}),
    })
    .eq("id", sale.id);
  if (error) return { error: "Não consegui salvar: " + error.message };
  revalidateSales();
  revalidatePath(`/dashboard/comprovantes/venda/${sale.id}`);
  return { saleId: sale.id };
}
