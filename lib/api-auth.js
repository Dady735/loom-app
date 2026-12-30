import { createClient } from './supabase/server';

export function apiError(message, status = 400) {
  return Response.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function requireApiUser() {
  const supabase = await createClient();
  if (!supabase) return { response: apiError('Authentication is not configured.', 503) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: apiError('Please log in to continue.', 401) };
  return { user };
}
