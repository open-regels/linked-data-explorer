// The LDE backend image a consumer starts (#425): a GHCR build of
// ghcr.io/open-regels/lde-backend, pinned by digest. The stable release by
// default; an acc build (sha-<commit>) on request. A tag alone can be moved,
// so a reference without a digest is refused, as is any other image.
import { pathToFileURL } from "node:url";

const IMAGE =
  /^ghcr\.io\/open-regels\/lde-backend:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}@sha256:[0-9a-f]{64}$/;

/** Returns `ref` when it is an lde-backend build pinned by digest; throws otherwise. */
export function checkBackendImage(ref) {
  if (!ref) throw new Error("backend-image is empty");
  if (!IMAGE.test(ref)) {
    throw new Error(
      `backend-image "${ref}" is not ghcr.io/open-regels/lde-backend:<tag>@sha256:<64 lowercase hex>`,
    );
  }
  return ref;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    checkBackendImage(process.argv[2] ?? "");
    // The action accepts the image only on this line: a guard above that does
    // not match (a symlinked path) prints nothing, and the action refuses.
    console.log("ok");
  } catch (err) {
    console.error(`::error::lde-stack: ${err.message}`);
    process.exit(1);
  }
}
