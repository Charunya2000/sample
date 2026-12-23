import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reads the current authenticated Portal session by forwarding
 * the request cookie to the existing OpenID session endpoint.
 */
async function getCurrentUserNuid(request) {
  const sessionUrl = new URL(
    "/api/openid/session",
    request.url,
  );

  const cookie = request.headers.get("cookie") || "";

  const sessionResponse = await fetch(sessionUrl, {
    method: "GET",
    headers: {
      cookie,
      accept: "application/json",
    },
    cache: "no-store",
  });

  if (!sessionResponse.ok) {
    throw new Error(
      `Could not load authenticated session: ` +
        `${sessionResponse.status} ` +
        `${sessionResponse.statusText}`,
    );
  }

  const session = await sessionResponse.json();

  /*
   * Keep the property that matches the actual response from:
   * GET /api/openid/session
   *
   * These alternatives support common session shapes.
   */
  const nuid =
    session?.user?.nuid ||
    session?.user?.NUID ||
    session?.nuid ||
    session?.NUID ||
    "";

  return String(nuid).trim().toUpperCase();
}

async function handler(request, context) {
  const { path } = await context.params;

  const segments = Array.isArray(path)
    ? path
    : [path].filter(Boolean);

  if (segments.length === 0) {
    return NextResponse.json(
      {
        error: "CMAT API path is missing.",
      },
      {
        status: 400,
      },
    );
  }

  const orchestrationBase = (
    process.env.ORCHESTRATION_API_BASE_URL || ""
  ).replace(/\/+$/, "");

  if (!orchestrationBase) {
    return NextResponse.json(
      {
        error:
          "ORCHESTRATION_API_BASE_URL is not configured.",
      },
      {
        status: 500,
      },
    );
  }

  let currentUserNuid;

  try {
    currentUserNuid =
      await getCurrentUserNuid(request);
  } catch (error) {
    console.error(
      "[CMAT Proxy] Could not resolve user NUID:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Could not resolve the authenticated user.",
        detail:
          error?.message || String(error),
      },
      {
        status: 401,
      },
    );
  }

  if (!currentUserNuid) {
    return NextResponse.json(
      {
        error:
          "Authenticated user NUID is missing.",
      },
      {
        status: 401,
      },
    );
  }

  const backendUrl =
    `${orchestrationBase}/api/cmat/` +
    segments
      .map(encodeURIComponent)
      .join("/");

  const headers = new Headers();

  /*
   * Forward the trusted user identity obtained from the
   * server-side authenticated session.
   */
  headers.set(
    "x-user-nuid",
    currentUserNuid,
  );

  const contentType =
    request.headers.get("content-type");

  const accept =
    request.headers.get("accept");

  if (contentType) {
    headers.set(
      "Content-Type",
      contentType,
    );
  }

  if (accept) {
    headers.set(
      "Accept",
      accept,
    );
  }

  //let body;

  //if (
    //request.method !== "GET" &&
    //request.method !== "HEAD"
  //) {
    //body = await request.arrayBuffer();
  //}

  let body;

if (
  request.method !== "GET" &&
  request.method !== "HEAD"
) {
  if (
    segments.join("/") === "track-changes" &&
    request.method === "POST"
  ) {
    const payload = await request.json();

    body = JSON.stringify({
      ...payload,
      nuid: currentUserNuid,
    });

    headers.set("Content-Type", "application/json");
  } else {
    body = await request.arrayBuffer();
  }
}

  try {
    console.log(
      `[CMAT Proxy] ${request.method} ` +
        `${segments.join("/")} ` +
        `for NUID ${currentUserNuid}`,
    );

    const response = await fetch(
      backendUrl,
      {
        method: request.method,
        headers,
        body,
        cache: "no-store",
      },
    );

    const responseHeaders =
      new Headers();

    const responseContentType =
      response.headers.get(
        "content-type",
      );

    if (responseContentType) {
      responseHeaders.set(
        "Content-Type",
        responseContentType,
      );
    }

    return new NextResponse(
      response.body,
      {
        status: response.status,
        statusText:
          response.statusText,
        headers: responseHeaders,
      },
    );
  } catch (error) {
    console.error(
      "[CMAT Proxy] " +
        "Orchestration request failed:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "CMAT orchestration request failed.",
        detail:
          error?.message ||
          String(error),
      },
      {
        status: 502,
      },
    );
  }
}

export const GET = handler;
export const POST = handler;
export const DELETE = handler;