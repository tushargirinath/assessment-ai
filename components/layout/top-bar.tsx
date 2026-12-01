import Link from "next/link";
import { Button } from "@/components/ui/button";

interface TopBarProps {
  userEmail?: string | null;
}

export function TopBar({ userEmail }: TopBarProps) {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-white/90 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center space-x-6">
          <Link href="/" className="flex items-center space-x-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white font-bold text-lg">
              A
            </span>
            <span className="text-xl font-bold tracking-tight text-text">
              Assessment AI
            </span>
          </Link>
          <nav className="hidden md:flex space-x-4">
            <Link
              href="/assessments"
              className="text-sm font-medium text-text-muted hover:text-brand-600 transition-colors"
            >
              Assessments
            </Link>
          </nav>
        </div>

        <div className="flex items-center space-x-4">
          {userEmail ? (
            <div className="flex items-center space-x-4">
              <span className="text-xs text-text-muted hidden sm:inline-block">
                {userEmail}
              </span>
              <form action="/auth/signout" method="post">
                <Button variant="secondary" size="sm" type="submit">
                  Sign out
                </Button>
              </form>
            </div>
          ) : (
            <div className="flex items-center space-x-3">
              <Link href="/login">
                <Button variant="ghost" size="sm">
                  Sign in
                </Button>
              </Link>
              <Link href="/signup">
                <Button variant="primary" size="sm">
                  Sign up
                </Button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
