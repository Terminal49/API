/** A list result as the SDK returns it for `format: 'both'`. */
export const bothFormats = <T>(
  mapped: T,
  raw: unknown = { data: [], included: [] },
) => ({ raw, mapped });
