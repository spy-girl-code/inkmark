import { Link, NavLink, Outlet } from 'react-router-dom';
import { ShoppingBag, User2, LayoutDashboard, Shirt } from 'lucide-react';
import { useCart } from '@/hooks/use-cart';
import { useAuth } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { ChatPanel } from '@/components/ai/chat-panel';
import { cn } from '@/lib/utils';

export function StoreLayout() {
  const { data: cart } = useCart();
  const { user } = useAuth();
  const count = cart?.itemCount ?? 0;

  return (
    <div className="flex min-h-screen flex-col">
      <div className="overflow-hidden border-b-2 border-foreground bg-accent py-1.5 text-accent-foreground">
        <div className="animate-slide-mark flex w-max gap-10 whitespace-nowrap text-xs font-bold uppercase tracking-[0.2em]">
          {Array.from({ length: 8 }).map((_, i) => (
            <span key={i}>Free shipping over $75 · Graphic tees only · New drop live</span>
          ))}
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b-2 border-foreground bg-background/95 backdrop-blur-sm">
        <div className="container flex h-16 items-center justify-between gap-4">
          <Link to="/" className="group flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center border-2 border-foreground bg-foreground text-background transition-transform duration-200 group-hover:-rotate-6">
              <Shirt className="size-4" />
            </span>
            <span className="font-display text-3xl leading-none tracking-wide">
              INK<span className="text-destructive">MARK</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-8 text-sm font-semibold uppercase tracking-wide md:flex">
            <NavLink to="/" className={navClass} end>
              Shop
            </NavLink>
            {user && (
              <NavLink to="/account" className={navClass}>
                Orders
              </NavLink>
            )}
          </nav>

          <div className="flex items-center gap-2">
            {user?.role === 'ADMIN' && (
              <Button asChild variant="ghost" size="sm">
                <Link to="/admin">
                  <LayoutDashboard className="size-4" /> Admin
                </Link>
              </Button>
            )}
            <Button asChild variant="ghost" size="icon" className="relative">
              <Link to="/cart" aria-label="Cart">
                <ShoppingBag className="size-5" />
                {count > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center bg-accent text-[10px] font-bold text-accent-foreground">
                    {count}
                  </span>
                )}
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={user ? '/account' : '/login'}>
                <User2 className="size-4" />
                {user ? 'Account' : 'Sign in'}
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="mt-auto border-t-2 border-foreground bg-foreground text-background">
        <div className="container flex flex-col gap-6 py-12 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-3">
            <p className="font-display text-4xl leading-none tracking-wide">
              INK<span className="text-accent">MARK</span>
            </p>
            <p className="max-w-sm text-sm text-background/70">
              Screenprinted graphic tees — limited runs, heavyweight blanks, and prints that survive
              the wash cycle.
            </p>
          </div>
          <p className="text-sm uppercase tracking-wider text-background/55">
            © {new Date().getFullYear()} Inkmark · Printed for wearing loud
          </p>
        </div>
      </footer>

      <ChatPanel />
    </div>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'relative text-muted-foreground transition-colors hover:text-foreground',
    isActive &&
      'text-foreground after:absolute after:-bottom-1 after:left-0 after:h-1 after:w-full after:bg-accent',
  );
