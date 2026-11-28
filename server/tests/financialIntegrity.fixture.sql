-- Esquema mínimo de integración; funciones/triggers financieros se cargan desde
-- los catálogos reales auditados, no una imitación del algoritmo de pagos.
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create type public.user_role as enum('SUPERADMIN','ADMIN','FACTURACION','SOPORTE','TECNICO_RED','CLIENTE');
create type public.invoice_status as enum('pending','paid','cancelled','exonerada');
create table public.profiles(id uuid primary key,role public.user_role,active boolean default true);
create table public.clients(id uuid primary key,first_name text default 'Cliente',last_name text default 'Sintético',document_number text,saldo_a_favor numeric(10,2) not null default 0,zone_id uuid);
create table public.zones(id uuid primary key,name text);
create table public.plans(id uuid primary key,name text);
create table public.service_contracts(id uuid primary key,client_id uuid references clients(id),contract_number text,service_type text,plan_id uuid,status text default 'active',monthly_fee numeric(10,2) default 70,start_date date default current_date,zone_id uuid);
create table public.referidos(id uuid primary key,referente_client_id uuid,referido_client_id uuid,monto_descuento numeric(10,2),estado text,invoice_id uuid,created_at timestamptz,applied_at timestamptz);
create table public.olt_onts(id uuid primary key,client_id uuid,contract_id uuid,olt_device_id uuid,retired_at timestamptz);
create table public.fo_nap_puertos(client_id uuid,infra_elemento_id uuid);
create table public.pagos_adelantados(id uuid primary key,contract_id uuid,client_id uuid,monto_total numeric(10,2),payment_method text,invoice_ids uuid[],created_by uuid default auth.uid());
create table public.invoice_number_counters(year integer primary key,last_value integer);
create table public.admin_audit_log(id bigint generated always as identity primary key,actor_id uuid,actor_role public.user_role,tabla text,accion text,entidad_id text,anterior jsonb,nuevo jsonb,motivo text,created_at timestamptz default now());
create table public.inventory_sentinel(id integer primary key,payload jsonb);
insert into public.inventory_sentinel values(1,'{"inventory":"unchanged","campo":"closed","olt":"synthetic","mikrotik":"synthetic","iptv":"synthetic"}');
