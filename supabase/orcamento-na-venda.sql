-- =====================================================================
-- Orçamento dentro da Venda direta
-- Rodar UMA vez no Supabase (SQL Editor), ANTES do deploy. Pode rodar de novo sem estragar nada.
--   fase       : 'orcamento' (ainda não é venda: não entra no faturamento nem na fila) | 'venda'
--   validade   : até quando o orçamento vale (o cliente só aprova até essa data)
--   aprovado_em: quando o cliente aprovou pelo link
--   rascunho   : a venda como foi digitada (itens, cores, fila, pagamento) — usado pra aprovar e pra editar
-- =====================================================================
alter table public.direct_sales add column if not exists fase text;
update public.direct_sales set fase = 'venda' where fase is null;
alter table public.direct_sales alter column fase set default 'venda';
alter table public.direct_sales alter column fase set not null;
do $$ begin
  alter table public.direct_sales add constraint direct_sales_fase_chk check (fase in ('orcamento', 'venda'));
exception when duplicate_object then null; end $$;

alter table public.direct_sales add column if not exists validade date;
alter table public.direct_sales add column if not exists aprovado_em timestamptz;
alter table public.direct_sales add column if not exists rascunho jsonb;

create index if not exists direct_sales_fase_idx on public.direct_sales (account_id, fase);
