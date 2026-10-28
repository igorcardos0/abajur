// The reason why a section of the settings only reads now (no contact with the app). The id is what the disabled controls
// point to with `aria-describedby`, so a screen reader hears why they do nothing.
export function ReadOnlyNote({
  id,
  reason,
}: {
  readonly id: string;
  readonly reason: string | null;
}) {
  if (reason === null) return null;
  return (
    <p id={id} role="status" className="text-small text-fg-secondary">
      {reason}
    </p>
  );
}
