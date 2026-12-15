import { Toaster as Sonner, ToasterProps } from "sonner";

// The apps are light-only: toasts never follow the system dark mode, and rich colours come from the palette tokens.
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      containerAriaLabel="Bildirişlər"
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--success-bg": "var(--color-success-soft)",
          "--success-border": "var(--color-success-border)",
          "--success-text": "var(--color-success-strong)",
          "--error-bg": "var(--color-danger-soft)",
          "--error-border": "var(--color-danger-border)",
          "--error-text": "var(--color-danger-strong)",
          "--warning-bg": "var(--color-warning-soft)",
          "--warning-border": "var(--color-warning-border)",
          "--warning-text": "var(--color-warning-strong)",
          "--info-bg": "var(--color-info-soft)",
          "--info-border": "var(--color-info-border)",
          "--info-text": "var(--color-info-strong)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
