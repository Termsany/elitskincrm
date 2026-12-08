import type { Instrumentation } from "next";

/** Server monitoring (lib/app-health): slow API answers from the start, and every server error Next.js captures. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { watchSlowRequests } = await import("@/lib/app-health");
  watchSlowRequests();
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureError } = await import("@/lib/app-health");
  await captureError(err, request.path, request.method, context.routePath);
};
