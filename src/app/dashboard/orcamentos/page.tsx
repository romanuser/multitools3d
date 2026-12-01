import { redirect } from "next/navigation";

// A aba Orçamentos foi pra dentro da Venda direta (modo "Orçamento").
export default function OrcamentosPage() {
  redirect("/dashboard/vendas?orcamento=1");
}
