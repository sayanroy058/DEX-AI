import { useState } from "react";
import { NavLink as RouterNavLink, useLocation, Link } from "react-router-dom";
import { LayoutDashboard, LineChart, Wallet, Users, Settings, Zap, Bell, Search, User, Building2, Sparkles, Repeat, Coins, Gift, CalendarClock, Bot, CircleHelp, Percent, TrendingUp, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { WalletDialog } from "@/components/wallet/WalletDialog";
import { SwapDialog } from "@/components/trade/SwapDialog";
import { useWallet, shortAddress, getWalletSourceLabel } from "@/lib/useWallet";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";
import logo from "@/assets/logo.png";

const navItems = [
  { to: "/trade", icon: LineChart, label: "Trade" },
  { to: "/trading-bots", icon: Bot, label: "Bots" },
  { to: "/markets", icon: LayoutDashboard, label: "Markets" },
  // { to: "/copy", icon: Users, label: "Copy" }, // Copy Trading hidden
  { to: "/prop", icon: Building2, label: "Prop Firm" },
  { to: "/p2p", icon: Repeat, label: "P2P" },
  { to: "/prediction", icon: TrendingUp, label: "Predict" },
  { to: "/token", icon: Coins, label: "Token" },
  { to: "/staking", icon: Lock, label: "Staking" },
  { to: "/sip", icon: CalendarClock, label: "SIP/SWP" },
  { to: "/rewards", icon: Gift, label: "Rewards" },
];

// Warm the lazy route chunk on hover/focus so the click doesn't wait on it.
const ROUTE_PREFETCH: Record<string, () => Promise<unknown>> = {
  "/markets": () => import("@/pages/Markets"),
};
const prefetchRoute = (to: string) => { void ROUTE_PREFETCH[to]?.().catch(() => {}); };

export function AppShell({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const isTradePage = location.pathname === "/trade";
  const w = useWallet();
  const [walletOpen, setWalletOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);

  return (
    <div className="min-h-screen w-full flex flex-col">
      <header className="h-14 px-3 sm:px-4 flex items-center gap-1 sm:gap-2 glass-strong border-b border-glass-border z-30 sticky top-0 overflow-hidden">
        <Link to="/" className="flex items-center gap-1.5 shrink-0">
          <img src={logo} alt="BitDx logo" className="h-8 w-8 rounded-lg shadow-glow-primary shrink-0 object-contain" />
          <span className="font-bold text-base sm:text-lg tracking-tight text-foreground">
            BitDx
          </span>
        </Link>

        <nav className="hidden lg:flex items-center gap-0.5 ml-3 overflow-x-auto">
          {navItems.map(item => item.to === "/prediction" ? (
            <button key={item.to} type="button" disabled title="Prediction is temporarily unavailable" className="px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap text-muted-foreground opacity-50 cursor-not-allowed"><item.icon className="h-3.5 w-3.5" />{item.label}</button>
          ) : (
            <RouterNavLink
              key={item.to}
              to={item.to}
              onMouseEnter={() => prefetchRoute(item.to)}
              onFocus={() => prefetchRoute(item.to)}
              className={({ isActive }) =>
                cn(
                  "px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 whitespace-nowrap",
                  "hover:bg-muted/50 hover:text-foreground",
                  isActive
                    ? "bg-primary/10 text-primary border border-primary/30 shadow-[0_0_12px_hsl(var(--primary)/0.2)]"
                    : "text-muted-foreground"
                )
              }
            >
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
            </RouterNavLink>
          ))}
        </nav>

        <div className="flex-1" />

        {/* Search hidden per request (2026-09-16):
        <div className="hidden xl:flex items-center gap-2 glass px-3 py-1.5 rounded-lg w-60">
          <Search className="h-3.5 w-3.5 text-muted-foreground" />
          <Input placeholder="Search markets, traders..." className="h-6 border-0 bg-transparent p-0.5 text-sm focus-visible:ring-0" />
          {/* <kbd className="text-[10px] text-muted-foreground border border-border rounded px-1">?K</kbd> * /}
        </div>
        */}

        {/* Notification bell hidden per request (2026-09-16):
        <Button variant="ghost" size="icon" className="relative hidden sm:flex shrink-0">
          <Bell className="h-4 w-4" />
          <span className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
        </Button>
        */}

        {w.connected && (
          <Button variant="ghost" size="icon" className="relative" title="Portfolio" asChild>
            <Link to="/portfolio">
              <Wallet className="h-4 w-4" />
            </Link>
          </Button>
        )}

        {w.connected && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSwapOpen(true)}
            className="h-8 text-xs glass border-primary/30 text-primary hover:bg-primary/10 hover:text-primary shrink-0"
            title="Swap tokens"
          >
            <Repeat className="h-3.5 w-3.5 sm:mr-1.5" />
            <span className="hidden sm:inline">Swap</span>
          </Button>
        )}

        <Button variant="outline" className={cn("glass px-2.5 sm:px-4", w.connected ? "border-buy/40 text-buy hover:bg-buy/10 hover:text-buy" : "border-primary/40 text-primary hover:bg-primary/10 hover:text-primary")} onClick={() => setWalletOpen(true)}>
          <span className={cn("mr-1 sm:mr-1.5 h-1.5 w-1.5 rounded-full animate-pulse", w.connected ? "bg-buy" : "bg-primary")} />
          <span className="hidden sm:inline">{w.connected ? `${getWalletSourceLabel(w.walletId)} · ${shortAddress(w.address)}` : "Connect Wallet"}</span>
          <span className="sm:hidden">{w.connected ? shortAddress(w.address) : "Connect"}</span>
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="rounded-full border border-border/60" title="Profile">
              <User className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="glass-strong border-glass-border w-64">
            <div className="px-2 py-2">
              <div className="text-sm font-semibold">{w.connected ? shortAddress(w.address) : "Anonymous Trader"}</div>
              <div className="text-[11px] text-muted-foreground">{w.connected ? getWalletSourceLabel(w.walletId) : "trader@bitdx.ai"}</div>
            </div>
            <DropdownMenuSeparator />
            <div className="px-2 py-2">
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Theme</div>
              <ThemeSwitcher compact />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild><Link to="/profile" className="cursor-pointer"><User className="h-3.5 w-3.5 mr-2 text-primary" /> My Profile</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/portfolio" className="cursor-pointer"><Wallet className="h-3.5 w-3.5 mr-2 text-primary" /> Portfolio</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/refer" className="cursor-pointer"><Gift className="h-3.5 w-3.5 mr-2 text-primary" /> Refer & Earn</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/affiliate" className="cursor-pointer"><Sparkles className="h-3.5 w-3.5 mr-2 text-primary" /> Affiliate</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/fee-tiers" className="cursor-pointer"><Percent className="h-3.5 w-3.5 mr-2 text-primary" /> Fee Discount</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/support" className="cursor-pointer"><CircleHelp className="h-3.5 w-3.5 mr-2 text-primary" /> Support</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/settings" className="cursor-pointer"><Settings className="h-3.5 w-3.5 mr-2 text-primary" /> Settings</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <WalletDialog open={walletOpen} onOpenChange={setWalletOpen} />
      <SwapDialog open={swapOpen} onOpenChange={setSwapOpen} />

      <nav className="lg:hidden flex items-center gap-1 px-2 py-2 glass-strong border-b border-glass-border overflow-x-auto scrollbar-none">
        {navItems.map(item => item.to === "/prediction" ? (
          <button key={item.to} type="button" disabled title="Prediction is temporarily unavailable" className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap text-muted-foreground opacity-50 cursor-not-allowed"><item.icon className="h-3.5 w-3.5" />{item.label}</button>
        ) : (
          <RouterNavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => cn("px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 whitespace-nowrap", isActive ? "bg-primary/15 text-primary" : "text-muted-foreground")}
          >
            <item.icon className="h-3.5 w-3.5" />
            {item.label}
          </RouterNavLink>
        ))}
      </nav>

      <main className={cn("flex-1", isTradePage ? "overflow-hidden" : "overflow-auto")}>
        {children}
      </main>
    </div>
  );
}
