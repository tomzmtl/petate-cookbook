// An icon of src/lib/icons.ts, as an SVG element in the page:
// <Icon shape={plus} />. The same element as src/components/Icon.astro. It is a
// picture only: the control around it has the name.
export default function Icon({ shape }: { shape: string }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: shape }}
    />
  );
}
