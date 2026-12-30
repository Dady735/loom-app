import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  encodeGoogleDriveHandoff,
  GOOGLE_DRIVE_HANDOFF_COOKIE,
  googleDriveHandoffOptions
} from '@/lib/google-drive-handoff';

export const runtime = 'nodejs';

function clearHandoff(response, origin) {
  response.cookies.set(GOOGLE_DRIVE_HANDOFF_COOKIE, '', {
    ...googleDriveHandoffOptions(origin.startsWith('https:')),
    maxAge: 0
  });
  return response;
}

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const requestedNext = searchParams.get('next');
  const next = requestedNext?.startsWith('/') && !requestedNext.startsWith('//') ? requestedNext : '/dashboard';
  const supabase = await createClient();

  if (code && supabase) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const response = NextResponse.redirect(`${origin}${next}`);
      const providerToken = data.session?.provider_token;
      const userId = data.session?.user?.id;
      if (providerToken && userId) {
        response.cookies.set(
          GOOGLE_DRIVE_HANDOFF_COOKIE,
          encodeGoogleDriveHandoff({ userId, token: providerToken, expiresIn: 3600 }),
          googleDriveHandoffOptions(origin.startsWith('https:'))
        );
      } else {
        clearHandoff(response, origin);
      }
      return response;
    }
  }

  return clearHandoff(
    NextResponse.redirect(`${origin}/login?error=auth_callback_failed`),
    origin
  );
}
