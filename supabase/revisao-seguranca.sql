-- Revisão de segurança (01/12): _contratos_trg é função de gatilho; ninguém precisa chamá-la pela API.
-- (Postgres já recusa chamá-la fora de um gatilho; isto só tira o alerta do Supabase.)
revoke execute on function public._contratos_trg() from public, anon, authenticated;
