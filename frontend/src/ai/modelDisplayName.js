// The display label is optional; routing and probes still use id and model.
export const modelDisplayName = (row) => row?.display_name || row?.model || "";
