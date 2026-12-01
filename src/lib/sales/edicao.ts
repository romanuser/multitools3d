import { isPendingMethod } from "./types";

// Quando uma venda pode ter os itens editados: orçamento sempre; venda só enquanto não foi paga
// (fiado/link sem nenhum recebimento). Venda paga na hora fica travada.
type Db = { from: (t: string) => any };   // eslint-disable-line @typescript-eslint/no-explicit-any

export type EdicaoInfo = { editable: boolean; reason?: string; fase: string };

export async function podeEditar(db: Db, sale: { id: string; fase: string; payment_method: string }): Promise<EdicaoInfo> {
  if (sale.fase === "orcamento") return { editable: true, fase: sale.fase };
  if (!isPendingMethod(sale.payment_method)) return { editable: false, fase: sale.fase, reason: "Venda já paga na hora: não dá pra editar." };
  const { data: rec } = await db.from("accounts_receivable").select("id, status, paid_amount").eq("direct_sale_id", sale.id).maybeSingle();
  if (!rec) return { editable: false, fase: sale.fase, reason: "Venda sem conta a receber." };
  if (rec.status !== "pendente" || Number(rec.paid_amount) > 0)
    return { editable: false, fase: sale.fase, reason: "Já tem pagamento recebido: não dá pra editar." };
  return { editable: true, fase: sale.fase };
}

