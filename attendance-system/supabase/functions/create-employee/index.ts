// ============================================================================
// Edge Function: create-employee  (OPTIONAL, recommended hardening)
//
// Creates an employee Supabase Auth user using the service-role key, which
// exists ONLY on the server (Supabase secrets) — never in an APK.
//
// The Admin app can work without this function (it creates the employee via
// a throwaway secondary Supabase client using the public anon key — see
// docs/SETUP_SUPABASE.md). Deploy this function if you prefer that Auth-user
// creation is a privileged server-side operation with an audit trail.
//
// Deploy:
//   supabase functions deploy create-employee
//   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=...   (usually auto-set)
//
// Request (Admin app, authenticated JWT in Authorization header):
//   POST { "email": "emp.acme.emp001@attend.local",
//          "password": "********",
//          "full_name": "Ali Raza",
//          "organization_id": "<uuid-from-admin-profile>" }
//
// Response: { "user_id": "<auth user uuid>" }
// The Admin app then inserts employees / work_schedules / salary_settings
// rows itself (RLS allows admins), exactly as in the no-Edge-Function flow.
// ============================================================================

import { createClient } from "jsr:@supabase/supabase-js@2";

// deno-lint-ignore no-explicit-any
declare const Deno: any;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error("Server is missing Supabase configuration secrets.");
    }

    // 1) Authenticate the caller and confirm they are an active admin.
    const authHeader = req.headers.get("Authorization") ?? "";
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userError } =
      await callerClient.auth.getUser();
    if (userError || !userData.user) {
      return json({ error: "Not authenticated." }, 401);
    }

    const { data: profile, error: profileError } = await callerClient
      .from("profiles")
      .select("role, is_active, organization_id")
      .eq("id", userData.user.id)
      .single();
    if (profileError || !profile || profile.role !== "admin" || !profile.is_active) {
      return json({ error: "Only administrators can create employees." }, 403);
    }

    // 2) Validate the request.
    const body = await req.json();

    // Optional action: reset an existing employee's password (Admin app
    // "Reset Employee Password" button). Service role stays server-side.
    if (String(body.action ?? "") === "reset_password") {
      const targetUserId = String(body.user_id ?? "");
      const newPassword = String(body.password ?? "");
      if (!targetUserId || newPassword.length < 6) {
        return json(
          { error: "user_id and password (>= 6 chars) are required." },
          400,
        );
      }
      const adminClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false },
      });
      const { error: updateError } = await adminClient.auth.admin.updateUserById(
        targetUserId,
        { password: newPassword },
      );
      if (updateError) {
        return json({ error: updateError.message }, 400);
      }
      return json({ ok: true }, 200);
    }
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const organizationId = String(body.organization_id ?? "");
    if (!email || password.length < 6 || !organizationId) {
      return json({ error: "email, password (>= 6 chars) and organization_id are required." }, 400);
    }
    // Admins may only create users inside their own organization.
    if (organizationId !== profile.organization_id) {
      return json({ error: "organization_id does not match your organization." }, 403);
    }

    // 3) Create the Auth user with the service role (server-side only).
    //    handle_new_user() trigger creates the profile from this metadata.
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });
    const { data: created, error: createError } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          organization_id: organizationId,
          role: "employee",
          full_name: String(body.full_name ?? ""),
        },
      });
    if (createError) {
      return json({ error: createError.message }, 400);
    }

    return json({ user_id: created.user.id }, 200);
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
