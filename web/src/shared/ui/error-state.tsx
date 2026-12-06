import { Button } from '@/components/ui/button';

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <p>{message}</p>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event) => {
            // A retry can swap this content at once; a click that keeps bubbling from a removed
            // node reads as outside to outer listeners (Leaflet then closes the popup).
            event.stopPropagation();
            onRetry();
          }}
        >
          Tentar de novo
        </Button>
      )}
    </div>
  );
}
