import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/api-auth';
import {
  decodeGoogleDriveHandoff,
  GOOGLE_DRIVE_HANDOFF_COOKIE,
  googleDriveHandoffOptions
} from '@/lib/google-drive-handoff';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

function clearHandoff(response, secure) {
  response.cookies.set(GOOGLE_DRIVE_HANDOFF_COOKIE, '', googleDriveHandoffOptions(secure, 0));
  return response;
}

function isSecureRequest(request) {
  return request.headers.get('x-forwarded-proto') === 'https' || new URL(request.url).protocol === 'https:';
}

export async function GET(request) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const secure = isSecureRequest(request);
  const cookieStore = await cookies();
  const raw = cookieStore.get(GOOGLE_DRIVE_HANDOFF_COOKIE)?.value;
  if (!raw) return NextResponse.json({ token: null }, { headers: noStore });

  const payload = decodeGoogleDriveHandoff(raw);
  if (!payload?.token || payload.userId !== auth.user.id) {
    return clearHandoff(
      NextResponse.json({ error: 'Invalid Google Drive session.' }, { status: 400, headers: noStore }),
      secure
    );
  }

  const response = NextResponse.json(
    { token: payload.token, expiresIn: payload.expiresIn || 3600 },
    { headers: noStore }
  );
  return clearHandoff(response, secure);
}

export async function DELETE(request) {
  const response = NextResponse.json({ ok: true }, { headers: noStore });
  return clearHandoff(response, isSecureRequest(request));
}
