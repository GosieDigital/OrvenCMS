import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';

export function NotFound() {
  return (
    <div className="flex flex-col items-start gap-3 p-6">
      <p className="num text-sm text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold">Nothing lives at this address</h1>
      <p className="max-w-prose text-sm text-muted-foreground">
        The entry or page may have been deleted, or it belongs to the other workspace.
      </p>
      <Button render={<Link to="/" />} variant="outline" size="sm">
        Back to the overview
      </Button>
    </div>
  );
}
