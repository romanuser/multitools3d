"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { aprovarOrcamento } from "@/lib/sales/actions";

export function AprovarOrcamentoButton({ token, total }: { token: string; total: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function aprovar() {
    setError(null);
    start(async () => {
      const r = await aprovarOrcamento(token);
      if (r.error) setError(r.error);
      else router.replace(`/comprovante/${token}?aprovado=1`);
    });
  }

  return (
    <div className="mb-6 print:hidden">
      {!confirm ? (
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="w-full bg-amber text-on-accent font-medium rounded-full px-5 py-3 text-sm"
        >
          Aprovar orçamento · {total}
        </button>
      ) : (
        <div className="rounded-2xl border border-amber/40 bg-amber-soft/40 p-4 text-center space-y-3">
          <p className="text-sm text-ink">
            Confirmar o pedido de <strong>{total}</strong>? A loja começa a produção e você recebe as opções de pagamento.
          </p>
          <div className="flex gap-2 justify-center">
            <button
              type="button"
              onClick={aprovar}
              disabled={pending}
              className="bg-amber text-on-accent font-medium rounded-full px-5 py-2.5 text-sm disabled:opacity-50"
            >
              {pending ? "Aprovando…" : "Sim, aprovar"}
            </button>
            <button
              type="button"
              onClick={() => setConfirm(false)}
              disabled={pending}
              className="border border-line rounded-full px-5 py-2.5 text-sm text-ink-muted"
            >
              Voltar
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-danger text-center mt-3">{error}</p>}
    </div>
  );
}
