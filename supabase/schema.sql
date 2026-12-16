-- Minhas Finanças: banco de dados no Supabase
-- Cole tudo no SQL Editor do Supabase e execute. Pode rodar de novo sem perder dados.
--
-- SEGURANÇA: as tabelas ficam no schema "financas", que a API pública não enxerga.
-- O app só usa as três funções abaixo, e cada uma exige a chave secreta do banco
-- (guardada aqui apenas como hash). Sem a chave não dá para ler nem gravar nada.

create schema if not exists financas;
revoke all on schema financas from public, anon, authenticated;

create table if not exists financas.bancos (
  id            text primary key,              -- sha256 da chave
  doc           jsonb,
  rev           bigint not null default 0,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- cópia automática diária (como os dados estavam antes da 1ª alteração do dia)
create table if not exists financas.backups (
  banco_id text not null references financas.bancos(id) on delete cascade,
  dia      date not null,
  doc      jsonb not null,
  primary key (banco_id, dia)
);

alter table financas.bancos  enable row level security;
alter table financas.backups enable row level security;
revoke all on all tables in schema financas from public, anon, authenticated;

create or replace function financas.hash_chave(p_chave text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_chave is null or length(p_chave) < 18 or length(p_chave) > 200 then
    raise exception 'Chave de sincronização inválida.';
  end if;
  return encode(sha256(convert_to(p_chave, 'UTF8')), 'hex');
end $$;

-- cria o banco da chave (se já existir, não mexe em nada)
create or replace function public.mf_criar(p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text := financas.hash_chave(p_chave);
begin
  if not exists (select 1 from financas.bancos where id = v_id) then
    if (select count(*) from financas.bancos) >= 20 then
      raise exception 'Limite de bancos atingido.';
    end if;
    insert into financas.bancos (id) values (v_id) on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mf_ler(p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text := financas.hash_chave(p_chave); v financas.bancos;
begin
  select * into v from financas.bancos where id = v_id;
  if not found then return jsonb_build_object('existe', false); end if;
  return jsonb_build_object('existe', true, 'rev', v.rev, 'doc', v.doc);
end $$;

-- só grava se ninguém gravou depois da leitura (p_rev); senão devolve o atual para o app juntar
create or replace function public.mf_gravar(p_chave text, p_doc jsonb, p_rev bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text := financas.hash_chave(p_chave); v financas.bancos;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object'
     or jsonb_typeof(p_doc->'txs') is distinct from 'array'
     or jsonb_typeof(p_doc->'accounts') is distinct from 'array' then
    raise exception 'Dados inválidos.';
  end if;
  if octet_length(p_doc::text) > 10000000 then raise exception 'Dados grandes demais.'; end if;
  select * into v from financas.bancos where id = v_id for update;
  if not found then raise exception 'Banco não encontrado para esta chave.'; end if;
  if v.rev is distinct from p_rev then
    return jsonb_build_object('ok', false, 'conflito', true, 'rev', v.rev, 'doc', v.doc);
  end if;
  if v.doc is not null then
    insert into financas.backups (banco_id, dia, doc)
    values (v_id, (now() at time zone 'America/Sao_Paulo')::date, v.doc) on conflict do nothing;
    delete from financas.backups where banco_id = v_id and dia < current_date - 30;
  end if;
  update financas.bancos set doc = p_doc, rev = v.rev + 1, atualizado_em = now() where id = v_id;
  return jsonb_build_object('ok', true, 'rev', v.rev + 1);
end $$;

revoke all on function financas.hash_chave(text) from public, anon, authenticated;
revoke all on function public.mf_criar(text), public.mf_ler(text), public.mf_gravar(text, jsonb, bigint) from public;
grant execute on function public.mf_criar(text), public.mf_ler(text), public.mf_gravar(text, jsonb, bigint) to anon, authenticated;

-- ---------- consultas prontas (só no painel do Supabase) ----------
create or replace view financas.lancamentos as
select left(b.id, 8) as banco, t->>'date' as data,
  case t->>'type' when 'income' then 'Receita' when 'expense' then 'Despesa' else 'Transferência' end as tipo,
  t->>'desc' as descricao,
  (select c->>'name' from jsonb_array_elements(b.doc->'categories') c where c->>'id' = t->>'catId' limit 1) as categoria,
  (select a->>'name' from jsonb_array_elements(b.doc->'accounts') a where a->>'id' = t->>'accountId' limit 1) as conta,
  (select k->>'name' from jsonb_array_elements(b.doc->'cards') k where k->>'id' = t->>'cardId' limit 1) as cartao,
  (t->>'amount')::numeric as valor, coalesce((t->>'paid')::boolean, false) as pago, t->>'notes' as observacao
from financas.bancos b, jsonb_array_elements(b.doc->'txs') t order by 2 desc;

create or replace view financas.contas as
select left(b.id, 8) as banco, a->>'name' as conta, a->>'type' as tipo, (a->>'initial')::numeric as saldo_inicial
from financas.bancos b, jsonb_array_elements(b.doc->'accounts') a;

create or replace view financas.cartoes as
select left(b.id, 8) as banco, k->>'name' as cartao, (k->>'limit')::numeric as limite,
  k->>'closingDay' as fechamento, k->>'dueDay' as vencimento
from financas.bancos b, jsonb_array_elements(b.doc->'cards') k;

create or replace view financas.parcelas as
select left(b.id, 8) as banco, d->>'name' as emprestimo, p->>'n' as numero, p->>'due' as vencimento,
  (p->>'amount')::numeric as valor, coalesce((p->>'paid')::boolean, false) as pago
from financas.bancos b, jsonb_array_elements(b.doc->'debts') d, jsonb_array_elements(d->'schedule') p;

revoke all on all tables in schema financas from public, anon, authenticated;
notify pgrst, 'reload schema';
