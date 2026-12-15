// POST /v1/analyze only sends analysisId (the statement file is uploaded
// directly to Storage by the frontend, not sent as base64 here).
export const BODY_LIMIT_BYTES = 64 * 1024
