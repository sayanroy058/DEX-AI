import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Zap, ArrowRight, TrendingUp, Layers, Bot, Shield, Globe, QrCode, Star, Download, Monitor, Laptop, Apple, Home, BarChart2, Wallet, Repeat, User, Menu, X, KeyRound, Banknote, LineChart, Lock, Eye, ServerCog, Boxes, Building2 } from "lucide-react";
import { WalletDialog } from "@/components/wallet/WalletDialog";
import { SwapDialog } from "@/components/trade/SwapDialog";
import { getWalletSourceLabel, shortAddress, useWallet } from "@/lib/useWallet";
import appStoreImg from "@/assets/app-store.png";
import playStoreImg from "@/assets/play-store.png";
import linuxIconImg from "@/assets/linux-icon.png";
import androidIconImg from "@/assets/android-icon.png";
import windowsIconImg from "@/assets/windows-icon.png";
import logo from "@/assets/logo.png";

export default function Landing() {
  const navigate = useNavigate();
  const wallet = useWallet();
  const [walletOpen, setWalletOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const sponsors = [
    { name: "Coinbase", logo: "https://logo.clearbit.com/coinbase.com" },
    { name: "Trust Wallet", logo: "/wallet-icons/trust.svg?v=2" },
    { name: "Binance Wallet", logo: "/wallet-icons/binance.svg?v=2" },
    { name: "Bybit", logo: "https://logo.clearbit.com/bybit.com" },
    { name: "OKX", logo: "https://logo.clearbit.com/okx.com" },
    { name: "Kraken", logo: "https://logo.clearbit.com/kraken.com" },
    { name: "Bitget", logo: "https://logo.clearbit.com/bitget.com" },
    { name: "MetaMask", logo: "https://logo.clearbit.com/metamask.io" },
    { name: "Chainlink", logo: "https://logo.clearbit.com/chain.link" },
  ];

  const goTrade = () => navigate("/trade");

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Navigation */}
      <header className="px-6 lg:px-10 h-16 flex items-center justify-between border-b border-glass-border glass-strong sticky top-0 z-30">
        <Link to="/" className="flex items-center gap-2">
          <img src={logo} alt="BitDx logo" className="h-9 w-9 rounded-lg shadow-lg object-contain" />
          <span className="font-bold text-lg tracking-tight text-foreground">BitDx</span>
        </Link>

        <nav className="hidden min-[1280px]:flex items-center gap-4 2xl:gap-6 text-sm text-muted-foreground whitespace-nowrap">
          <Link to="/trade" className="hover:text-foreground transition-colors">Trade</Link>
          <Link to="/trading-bots" className="hover:text-foreground transition-colors">Bots</Link>
          <Link to="/markets" className="hover:text-foreground transition-colors">Market</Link>
          {/* <Link to="/copy" className="hover:text-foreground transition-colors">Copy</Link> Copy Trading hidden */}
          <Link to="/prop" className="hover:text-foreground transition-colors">Prop Firm</Link>
          <Link to="/p2p" className="hover:text-foreground transition-colors">P2P</Link>
          <button type="button" disabled title="Prediction is temporarily unavailable" className="opacity-50 cursor-not-allowed">Predict</button>
          <Link to="/token" className="hover:text-foreground transition-colors">Token</Link>
          <Link to="/staking" className="hover:text-foreground transition-colors">Staking</Link>
          <Link to="/sip" className="hover:text-foreground transition-colors">SIP/SWP</Link>
          <Link to="/rewards" className="hover:text-foreground transition-colors">Rewards</Link>
        </nav>

        <div className="flex items-center gap-2">
          {wallet.connected && (
            <Button variant="ghost" size="icon" asChild className="hidden sm:inline-flex rounded-full" title="Portfolio">
              <Link to="/portfolio"><Wallet className="h-4 w-4" /></Link>
            </Button>
          )}
          {wallet.connected && (
            <Button
              variant="outline"
              onClick={() => setSwapOpen(true)}
              className="h-10 border-primary/30 bg-background/70 px-3 sm:px-5 text-primary hover:bg-primary/10 hover:text-primary"
              title="Swap tokens"
            >
              <Repeat className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Swap</span>
            </Button>
          )}
          <Button
            onClick={() => setWalletOpen(true)}
            className={wallet.connected
              ? "h-10 max-w-[190px] sm:max-w-none rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 sm:px-5 text-emerald-600 shadow-none hover:bg-emerald-500/10 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 text-xs sm:text-sm"
              : "bg-gradient-to-r from-cyan-400 via-blue-500 to-purple-600 hover:from-cyan-300 hover:via-blue-400 hover:to-purple-500 text-white font-semibold px-4 sm:px-6 h-10 rounded-lg shadow-lg shadow-blue-500/20 text-xs sm:text-sm"}
            aria-label={wallet.connected ? `Connected wallet ${getWalletSourceLabel(wallet.walletId)} ${wallet.address ?? ""}` : "Connect wallet"}
          >
            {wallet.connected ? (
              <>
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                <span className="truncate">{getWalletSourceLabel(wallet.walletId)} · {shortAddress(wallet.address)}</span>
              </>
            ) : "Connect"}
          </Button>
          {wallet.connected && (
            <Button variant="outline" size="icon" asChild className="hidden sm:inline-flex rounded-full" title="Profile">
              <Link to="/profile"><User className="h-4 w-4" /></Link>
            </Button>
          )}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="min-[1280px]:hidden p-2 text-muted-foreground hover:text-foreground transition-colors"
          >
            {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="min-[1280px]:hidden fixed inset-x-0 top-16 bg-card/95 backdrop-blur-lg border-b border-border z-40 py-6 px-6 flex flex-col gap-4">
          <Link to="/trade" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Trade</Link>
          <Link to="/trading-bots" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Bots</Link>
          <Link to="/markets" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Market</Link>
          {/* <Link to="/copy" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Copy</Link> Copy Trading hidden */}
          <Link to="/prop" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Prop Firm</Link>
          <Link to="/p2p" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>P2P</Link>
          <button type="button" disabled title="Prediction is temporarily unavailable" className="text-muted-foreground opacity-50 cursor-not-allowed text-left font-medium py-2 border-b border-border/60">Predict</button>
          <Link to="/token" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Token</Link>
          <Link to="/staking" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Staking</Link>
          <Link to="/sip" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>SIP/SWP</Link>
          <Link to="/rewards" className="text-muted-foreground hover:text-foreground font-medium py-2 border-b border-border/60" onClick={() => setMobileMenuOpen(false)}>Rewards</Link>
        </div>
      )}

      {/* Hero Section */}
      <div className="relative min-h-[calc(100svh-4rem)] flex items-center justify-center px-6 py-12 md:py-16 overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(56,189,248,0.2),transparent_38%),radial-gradient(circle_at_82%_22%,rgba(124,58,237,0.16),transparent_34%),linear-gradient(180deg,rgba(6,11,42,0.35)_0%,rgba(6,11,42,0)_60%)]" />
        {/* Animated floating orbs */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute top-[12%] left-[8%] w-72 h-72 rounded-full bg-cyan-500/10 blur-3xl animate-[pulse_6s_ease-in-out_infinite]" />
          <div className="absolute top-[20%] right-[6%] w-64 h-64 rounded-full bg-purple-600/10 blur-3xl animate-[pulse_8s_ease-in-out_2s_infinite]" />
          <div className="absolute bottom-[18%] left-[18%] w-48 h-48 rounded-full bg-blue-500/10 blur-2xl animate-[pulse_7s_ease-in-out_1s_infinite]" />
          <div className="absolute bottom-[10%] right-[15%] w-56 h-56 rounded-full bg-cyan-400/8 blur-3xl animate-[pulse_9s_ease-in-out_3s_infinite]" />
          {/* Floating particles */}
          {[...Array(18)].map((_, i) => (
            <div
              key={i}
              className="absolute rounded-full bg-cyan-400/30"
              style={{
                width: `${2 + (i % 3)}px`,
                height: `${2 + (i % 3)}px`,
                left: `${5 + (i * 5.3) % 90}%`,
                top: `${10 + (i * 7.1) % 80}%`,
                animation: `float-particle ${4 + (i % 5)}s ease-in-out ${(i * 0.4) % 3}s infinite`,
                opacity: 0.4 + (i % 4) * 0.1,
              }}
            />
          ))}
          {/* Grid lines shimmer */}
          <div className="absolute inset-0 opacity-[0.04]" style={{
            backgroundImage: 'linear-gradient(rgba(56,189,248,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.8) 1px, transparent 1px)',
            backgroundSize: '80px 80px',
          }} />
          {/* Orbiting ring */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full border border-cyan-500/5" style={{ animation: 'spin-slow 30s linear infinite' }}>
            <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-cyan-400/50 blur-[2px]" />
          </div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] rounded-full border border-purple-500/5" style={{ animation: 'spin-slow 45s linear reverse infinite' }}>
            <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-purple-400/50 blur-[2px]" />
          </div>
        </div>
        <style>{`
          @keyframes float-particle {
            0%, 100% { transform: translateY(0px) translateX(0px); opacity: 0.3; }
            33% { transform: translateY(-18px) translateX(8px); opacity: 0.7; }
            66% { transform: translateY(-8px) translateX(-10px); opacity: 0.5; }
          }
          @keyframes spin-slow {
            from { transform: translate(-50%, -50%) rotate(0deg); }
            to   { transform: translate(-50%, -50%) rotate(360deg); }
          }
          @keyframes shooting-star {
            0%   { left: -15%; opacity: 0; }
            5%   { opacity: 1; }
            60%  { opacity: 0.6; }
            100% { left: 110%; opacity: 0; }
          }
        `}</style>
        <div className="relative max-w-3xl w-full text-center space-y-8">
          {/* Badge */}
          <div className="mx-auto max-w-full">
            <span className="inline-block max-w-[92vw] sm:max-w-none text-center whitespace-normal break-words leading-snug text-base font-semibold text-muted-foreground px-4 py-2 rounded-full border border-border bg-muted/50">
              ⚡ AI-Powered Multi-Asset Trading Platform
            </span>
          </div>

          {/* Main Heading */}
          <div className="space-y-4">
            <h1 className="text-4xl md:text-6xl lg:text-[64px] font-black tracking-tight leading-[1.02]">
              <span className="block text-foreground mb-2">ALL IN ONE</span>
              <span className="block bg-gradient-to-r from-cyan-400 via-blue-500 to-purple-600 bg-clip-text text-transparent">
                AI-POWERED DEX
              </span>
            </h1>
          </div>

          {/* Description */}
          <p className="text-base md:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed tracking-wide">
            Trade Crypto, Forex, Stocks & Commodities with institutional-grade Al intelligence.
            <br />
            One platform | Every market | Zero limits
            
          </p>

          {/* CTA Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center pt-4">
            <Button 
              onClick={goTrade}
              className="bg-gradient-to-r from-cyan-400 via-blue-500 to-purple-600 hover:from-cyan-300 hover:via-blue-400 hover:to-purple-500 text-white font-bold px-8 h-12 rounded-lg text-base flex items-center justify-center gap-2 shadow-lg shadow-blue-500/25"
            >
              Start Trading <ArrowRight className="h-5 w-5" />
            </Button>
            <Button 
              onClick={() => navigate("/markets")}
              variant="outline"
              className="border-border text-muted-foreground hover:text-foreground hover:border-primary/50 font-bold px-8 h-12 rounded-lg text-base bg-transparent"
            >
              Explore Markets
            </Button>
          </div>
        </div>
      </div>

      {/* Stats + Asset Section */}
      <section className="relative overflow-hidden px-6 py-16 lg:px-10 bg-card border-y border-border">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_18%,rgba(22,175,255,0.12),transparent_35%),radial-gradient(circle_at_85%_12%,rgba(90,92,255,0.1),transparent_35%)]" />
        <div className="relative max-w-7xl mx-auto space-y-14">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { value: "$184B+", label: "Volume Traded" },
              { value: "1.2M+", label: "Active Traders" },
              { value: "350+", label: "Markets" },
              { value: "90+", label: "Blockchains" },
            ].map((item) => (
              <div key={item.label} className="rounded-2xl border border-primary/30 bg-background/75 px-5 py-6 text-center shadow-[0_0_20px_rgba(34,211,238,0.08)]">
                <p className="text-3xl md:text-4xl font-black bg-gradient-to-r from-primary to-violet-500 bg-clip-text text-transparent">{item.value}</p>
                <p className="text-muted-foreground text-sm mt-1">{item.label}</p>
              </div>
            ))}
          </div>

          <div className="text-center space-y-3">
            <p className="text-cyan-600 dark:text-cyan-400 text-xs md:text-sm font-semibold tracking-[0.22em] uppercase">Everything In One Place</p>
            <h2 className="text-3xl md:text-5xl font-black text-foreground">Trade Any Asset Class</h2>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { title: "Crypto", sub: "Spot & Futures", icon: TrendingUp, color: "text-cyan-600 dark:text-cyan-400 bg-cyan-500/15 border-cyan-500/35" },
              { title: "AI Agent Trading", sub: "AI Automated Strategies", icon: Bot, color: "text-emerald-600 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/35" },
              { title: "Bot Trading", sub: "AI-Powered Bots", icon: Bot, color: "text-amber-600 dark:text-amber-300 bg-amber-500/15 border-amber-500/35" },
              // Forex/Commodities/Stocks: listed per request, but not yet
              // live on the exchange (matching-engine's disabledMarkets —
              // no order book exists for these today), so these cards are
              // deliberately plain divs with no link/onClick, same as every
              // other card in this grid — nothing here claims they're
              // tradable right now.
              { title: "Forex", sub: "Major & Minor Pairs", icon: Banknote, color: "text-blue-600 dark:text-blue-300 bg-blue-500/15 border-blue-500/35" },
              { title: "Commodities", sub: "Gold, Silver & Oil", icon: Boxes, color: "text-orange-600 dark:text-orange-300 bg-orange-500/15 border-orange-500/35" },
              { title: "Stocks", sub: "Global Equities", icon: Building2, color: "text-purple-600 dark:text-purple-300 bg-purple-500/15 border-purple-500/35" },
            ].map((item) => (
              <div key={item.title} className="group rounded-2xl border border-border bg-background/75 p-5 md:p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
                <div className={`h-10 w-10 rounded-xl border flex items-center justify-center mb-4 ${item.color} group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all`}>
                  <item.icon className="h-5 w-5" />
                </div>
                <h3 className="text-foreground text-2xl font-semibold mb-1">{item.title}</h3>
                <p className="text-muted-foreground text-sm">{item.sub}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="py-20 px-6 lg:px-10 bg-background">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16 space-y-4">
            <h2 className="text-4xl md:text-5xl font-black text-foreground">Built for serious traders</h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              FROM FIRST TRADE TO FULL TIME PRO | ALL TOOLS INCLUDED
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* Pro Charting */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <TrendingUp className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Pro Charting</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Lightning-fast charts with 50+ indicators & drawing tools.</p>
            </div>

            {/* Spot · Futures · Options */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <Layers className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Spot · Futures · Options</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Trade every market type from one unified terminal.</p>
            </div>

            {/* AI Agents & Bots */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <Bot className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">AI Agents & Bots</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Automate strategies with AI-powered trading assistants.</p>
            </div>

            {/* Self-Custody */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <Shield className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Self-Custody</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Connect MetaMask, Trust Wallet, Binance Wallet, Coinbase, and Bitget.</p>
            </div>

            {/* Multi-Asset */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <Globe className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Multi-Asset</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Crypto, Forex, Commodities and Stocks in one place.</p>
            </div>

            {/* Up to 100× Leverage */}
            <div className="group border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6 hover:border-primary/50 hover:shadow-xl hover:shadow-primary/10 transition-all">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4 group-hover:shadow-lg group-hover:shadow-cyan-500/50 transition-all">
                <Zap className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Up to 100× Leverage</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Deep liquidity and ultra-low fees on every fill.</p>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="py-20 px-6 lg:px-10 bg-card border-y border-border">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16 space-y-4">
            <p className="text-cyan-600 dark:text-cyan-400 text-xs md:text-sm font-semibold tracking-[0.22em] uppercase">Getting Started</p>
            <h2 className="text-4xl md:text-5xl font-black text-foreground">How It Works</h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              Three steps from zero to trading — no account forms, no KYC upload, no waiting.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                step: "01",
                icon: KeyRound,
                title: "Connect Your Wallet",
                desc: "MetaMask, Coinbase Wallet, Binance Wallet, Bitget, or any mobile wallet via WalletConnect. Your wallet address is your identity — no email, no password.",
              },
              {
                step: "02",
                icon: Banknote,
                title: "Fund Your Account",
                desc: "Deposit from your connected wallet straight into your Spot balance. Move funds between Spot, Futures, Staking, Prediction, and P2P any time.",
              },
              {
                step: "03",
                icon: LineChart,
                title: "Trade, Stake, or Automate",
                desc: "Place Spot and Futures orders, run a trading bot, stake BI2X, set up a recurring SIP, or trade P2P directly with other users.",
              },
            ].map((item) => (
              <div key={item.step} className="relative rounded-2xl border border-border bg-background/75 p-6 md:p-8">
                <span className="absolute top-5 right-6 text-5xl font-black text-muted-foreground/10 select-none">{item.step}</span>
                <div className="h-12 w-12 rounded-xl bg-cyan-500/20 flex items-center justify-center mb-5">
                  <item.icon className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
                </div>
                <h3 className="text-xl font-bold text-foreground mb-2">{item.title}</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Trust */}
      <section className="py-20 px-6 lg:px-10 bg-background">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16 space-y-4">
            <p className="text-cyan-600 dark:text-cyan-400 text-xs md:text-sm font-semibold tracking-[0.22em] uppercase">Security & Trust</p>
            <h2 className="text-4xl md:text-5xl font-black text-foreground">You hold the keys</h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              BitDx never asks for your seed phrase and never takes custody of your wallet.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4">
                <Lock className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Non-Custodial Login</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">You sign in by signing a message with your own wallet — MetaMask, Coinbase Wallet, Binance Wallet, Bitget, or WalletConnect. No password is ever stored.</p>
            </div>

            <div className="border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4">
                <Eye className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">You Approve Every Withdrawal</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">On-chain deposits and withdrawals go through your own wallet's confirmation prompt — BitDx can never move funds out of your wallet without your signature.</p>
            </div>

            <div className="border border-border bg-gradient-to-br from-card to-muted/40 backdrop-blur rounded-2xl p-6">
              <div className="h-12 w-12 rounded-lg bg-cyan-500/20 flex items-center justify-center mb-4">
                <ServerCog className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">Separated Wallet Areas</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">Spot, Futures, Staking, Prediction, and P2P balances are kept in separate pools — funds only move between them when you explicitly transfer them.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile App Download Section */}
      <section className="hidden relative overflow-hidden py-20 px-6 lg:px-10 bg-background">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_40%,rgba(9,184,255,0.16),transparent_36%),radial-gradient(circle_at_88%_38%,rgba(0,115,255,0.12),transparent_32%)]" />
        <div className="relative max-w-7xl mx-auto flex flex-col lg:grid lg:grid-cols-[1fr_auto_1fr] gap-10 items-center">
          {/* Left Side - Content */}
          <div className="space-y-7">
            <div className="flex flex-col sm:flex-row items-start gap-3 sm:gap-4 md:gap-6">
              <div className="hidden sm:block text-cyan-400/95 text-[64px] md:text-[84px] font-black tracking-tight leading-[0.8] [writing-mode:vertical-rl] rotate-180">
                Trade
              </div>
              <div className="block sm:hidden text-cyan-400/95 text-4xl font-black tracking-tight leading-[0.88] mb-0">
                Trade
              </div>
              <h2 className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-black leading-[0.88] tracking-tight">
                <span className="block text-foreground">Anytime</span>
                <span className="block text-cyan-400">Anywhere</span>
                <span className="block text-foreground">Any Device</span>
              </h2>
            </div>

            <p className="text-base md:text-lg text-muted-foreground max-w-xl">
              Native apps for mobile and desktop with the same lightning-fast experience.
            </p>

            <div className="flex flex-col sm:flex-row gap-3.5 pt-1">
              <button className="w-full sm:w-[300px] border border-border bg-card/70 transition-all rounded-2xl pl-5 pr-4 py-2.5 flex items-center gap-4 opacity-60 pointer-events-none">
                <div className="h-12 w-12 rounded-lg bg-black/20 flex items-center justify-center flex-shrink-0 overflow-hidden">
                  <img src={appStoreImg} alt="App Store" className="w-8 h-8 object-contain grayscale opacity-40" />
                </div>
                <div className="text-left">
                  <div className="text-[9px] text-muted-foreground">Download on the</div>
                  <div className="text-[22px] leading-none font-extrabold text-muted-foreground">App Store</div>
                </div>
              </button>
              <button className="w-full sm:w-[300px] border border-border bg-card/70 transition-all rounded-2xl pl-5 pr-4 py-2.5 flex items-center gap-4 opacity-60 pointer-events-none">
                <div className="h-12 w-12 rounded-lg bg-black/20 flex items-center justify-center flex-shrink-0 overflow-hidden">
                  <img src={playStoreImg} alt="Google Play" className="w-8 h-8 object-contain grayscale opacity-40" />
                </div>
                <div className="text-left">
                  <div className="text-[9px] text-muted-foreground">GET IT ON</div>
                  <div className="text-[22px] leading-none font-extrabold text-muted-foreground">Google Play</div>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                { label: "Windows", sub: "Download for", img: windowsIconImg },
                { label: "Mac", sub: "Download for", img: "https://cdn.simpleicons.org/apple/ffffff" },
                { label: "Linux", sub: "Download for", img: linuxIconImg },
                { label: "APK", sub: "Download", img: androidIconImg },
              ].map((item) => (
                <button
                  key={item.label}
                  className="border border-border bg-card/70 hover:border-primary/60 hover:bg-muted/70 transition-all rounded-2xl px-3 py-2.5 flex items-center gap-2 sm:gap-4 group min-w-0"
                >
                  <div className="h-10 w-10 sm:h-12 sm:w-12 rounded-lg bg-black/20 flex items-center justify-center flex-shrink-0 overflow-hidden">
                    <img src={item.img} alt={item.label} className="w-7 h-7 sm:w-8 sm:h-8 object-contain" />
                  </div>
                  <div className="text-left min-w-0">
                    <div className="text-[9px] text-muted-foreground group-hover:text-foreground transition-colors truncate">{item.sub}</div>
                    <div className="text-base sm:text-[22px] leading-none font-extrabold text-foreground truncate">{item.label}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Center - QR Code (hidden on mobile) */}
          <div className="hidden lg:flex flex-col items-center justify-center gap-5">
            <div className="w-56 h-56 md:w-60 md:h-60 rounded-[2rem] bg-white p-5 flex items-center justify-center shadow-[0_0_40px_rgba(18,197,255,0.35)]">
              <img
                src="https://upload.wikimedia.org/wikipedia/commons/d/d0/QR_code_for_mobile_English_Wikipedia.svg"
                alt="QR Code"
                className="w-full h-full"
              />
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="h-9 w-9 rounded-xl bg-cyan-500/20 flex items-center justify-center">
                <QrCode className="h-[18px] w-[18px] text-cyan-400" />
              </div>
              <p className="text-base md:text-lg text-muted-foreground text-center">Scan to download on your mobile</p>
            </div>
          </div>

          {/* Right Side - Mobile Mockup (hidden on mobile) */}
          <div className="hidden lg:flex justify-center lg:justify-end">
            <div className="relative">
              {/* Phone frame */}
              <div className="w-72 rounded-[2.8rem] bg-gradient-to-b from-slate-700 to-slate-900 p-2 shadow-[0_0_50px_rgba(7,153,255,0.3)] border border-cyan-500/40">
                {/* Notch */}
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-40 h-7 bg-black rounded-b-3xl z-20" />
                
                {/* Screen */}
                <div className="relative w-full rounded-[2.3rem] bg-gradient-to-b from-blue-900 to-slate-950 overflow-hidden flex flex-col" style={{height: '580px'}}>
                  {/* Content */}
                  <div className="p-6 pt-10 flex flex-col flex-1 overflow-hidden">
                    {/* Status bar area */}
                    <div className="flex justify-between items-center mb-6 px-2">
                      <span className="text-white text-sm font-semibold">9:41</span>
                      <div className="flex gap-1">
                        <div className="w-0.5 h-3 bg-white rounded-full opacity-70" />
                        <div className="w-0.5 h-3 bg-white rounded-full opacity-70" />
                      </div>
                    </div>

                    {/* Asset Selector */}
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2">
                        <span className="text-white font-bold text-lg">BTC-PERP</span>
                        <span className="text-slate-400 text-xs">▼</span>
                      </div>
                      <Star className="h-5 w-5 text-slate-400" />
                    </div>

                    {/* Price */}
                    <div className="mb-4">
                      <div className="text-4xl font-bold text-white">$67,454.42</div>
                      <div className="text-sm text-emerald-400 mt-1">+2.34% (+1,542.81)</div>
                    </div>

                    {/* Time buttons */}
                    <div className="flex gap-2 mb-4 text-xs">
                      <button className="bg-blue-600 text-white px-3 py-1.5 rounded font-semibold">1H</button>
                      <button className="text-slate-300 px-3 py-1.5">1D</button>
                      <button className="text-slate-300 px-3 py-1.5">1W</button>
                      <button className="text-slate-300 px-3 py-1.5">1M</button>
                      <button className="text-slate-300 px-3 py-1.5">1Y</button>
                    </div>

                    {/* Chart */}
                    <div className="flex-1 mb-4 relative">
                      <svg className="w-full h-full" viewBox="0 0 240 80" preserveAspectRatio="none">
                        {/* Subtle grid lines */}
                        <line x1="0" y1="20" x2="240" y2="20" stroke="rgba(99,102,241,0.15)" strokeWidth="0.5"/>
                        <line x1="0" y1="40" x2="240" y2="40" stroke="rgba(99,102,241,0.15)" strokeWidth="0.5"/>
                        <line x1="0" y1="60" x2="240" y2="60" stroke="rgba(99,102,241,0.15)" strokeWidth="0.5"/>
                        {/* Candlesticks — wick then body, bullish=green, bearish=red */}
                        {/* c1 bear */ }<line x1="9" y1="68" x2="9" y2="58" stroke="#ef4444" strokeWidth="0.8"/><rect x="6" y="62" width="6" height="6" fill="#ef4444" rx="0.5"/>
                        {/* c2 bull */ }<line x1="22" y1="62" x2="22" y2="52" stroke="#22c55e" strokeWidth="0.8"/><rect x="19" y="55" width="6" height="7" fill="#22c55e" rx="0.5"/>
                        {/* c3 bull */ }<line x1="35" y1="56" x2="35" y2="44" stroke="#22c55e" strokeWidth="0.8"/><rect x="32" y="47" width="6" height="9" fill="#22c55e" rx="0.5"/>
                        {/* c4 bear */ }<line x1="48" y1="49" x2="48" y2="40" stroke="#ef4444" strokeWidth="0.8"/><rect x="45" y="43" width="6" height="6" fill="#ef4444" rx="0.5"/>
                        {/* c5 bull */ }<line x1="61" y1="45" x2="61" y2="34" stroke="#22c55e" strokeWidth="0.8"/><rect x="58" y="36" width="6" height="9" fill="#22c55e" rx="0.5"/>
                        {/* c6 bull */ }<line x1="74" y1="37" x2="74" y2="27" stroke="#22c55e" strokeWidth="0.8"/><rect x="71" y="29" width="6" height="8" fill="#22c55e" rx="0.5"/>
                        {/* c7 bear */ }<line x1="87" y1="34" x2="87" y2="24" stroke="#ef4444" strokeWidth="0.8"/><rect x="84" y="27" width="6" height="7" fill="#ef4444" rx="0.5"/>
                        {/* c8 bull */ }<line x1="100" y1="30" x2="100" y2="20" stroke="#22c55e" strokeWidth="0.8"/><rect x="97" y="22" width="6" height="8" fill="#22c55e" rx="0.5"/>
                        {/* c9 bull */ }<line x1="113" y1="26" x2="113" y2="16" stroke="#22c55e" strokeWidth="0.8"/><rect x="110" y="18" width="6" height="8" fill="#22c55e" rx="0.5"/>
                        {/* c10 bear */}<line x1="126" y1="24" x2="126" y2="14" stroke="#ef4444" strokeWidth="0.8"/><rect x="123" y="17" width="6" height="7" fill="#ef4444" rx="0.5"/>
                        {/* c11 bull */}<line x1="139" y1="21" x2="139" y2="11" stroke="#22c55e" strokeWidth="0.8"/><rect x="136" y="13" width="6" height="8" fill="#22c55e" rx="0.5"/>
                        {/* c12 bull */}<line x1="152" y1="18" x2="152" y2="8"  stroke="#22c55e" strokeWidth="0.8"/><rect x="149" y="10" width="6" height="8" fill="#22c55e" rx="0.5"/>
                        {/* c13 bear */}<line x1="165" y1="16" x2="165" y2="7"  stroke="#ef4444" strokeWidth="0.8"/><rect x="162" y="10" width="6" height="6" fill="#ef4444" rx="0.5"/>
                        {/* c14 bull */}<line x1="178" y1="14" x2="178" y2="5"  stroke="#22c55e" strokeWidth="0.8"/><rect x="175" y="7"  width="6" height="7" fill="#22c55e" rx="0.5"/>
                        {/* c15 bull */}<line x1="191" y1="11" x2="191" y2="3"  stroke="#22c55e" strokeWidth="0.8"/><rect x="188" y="5"  width="6" height="6" fill="#22c55e" rx="0.5"/>
                        {/* c16 bear */}<line x1="204" y1="10" x2="204" y2="2"  stroke="#ef4444" strokeWidth="0.8"/><rect x="201" y="5"  width="6" height="5" fill="#ef4444" rx="0.5"/>
                        {/* c17 bull — latest */}<line x1="217" y1="9" x2="217" y2="1"  stroke="#22c55e" strokeWidth="0.8"/><rect x="214" y="3"  width="6" height="6" fill="#22c55e" rx="0.5"/>
                        {/* live price dashed line */}
                        <line x1="0" y1="6" x2="240" y2="6" stroke="#22d3ee" strokeWidth="0.7" strokeDasharray="3,2"/>
                      </svg>
                    </div>

                    {/* Tabs */}
                    <div className="flex gap-6 mb-4 text-sm border-b border-slate-700 pb-3">
                      <button className="text-cyan-400 font-bold">Positions</button>
                      <button className="text-slate-400">Orders</button>
                    </div>

                    {/* Position Details */}
                    <div className="mb-4 text-sm space-y-2">
                      <div className="flex justify-between">
                        <span className="text-slate-300">BTC-PERP</span>
                        <span className="text-emerald-400 font-semibold">Long</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-400">2.50 BTC</span>
                        <span className="text-emerald-400 font-semibold">+1,542.81</span>
                      </div>
                      <div className="text-xs text-slate-500">$168,635.50</div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex gap-3 mb-2">
                      <button className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-white py-2.5 rounded-lg font-bold text-sm transition-colors">↑ Long</button>
                      <button className="flex-1 bg-red-500 hover:bg-red-600 text-white py-2.5 rounded-lg font-bold text-sm transition-colors">↓ Short</button>
                    </div>
                  </div>

                  {/* Bottom Nav Bar removed as requested */}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Sponsor Marquee
      <section className="relative overflow-hidden px-6 py-10 lg:px-10 bg-card border-y border-border">
        <style>{`
          @keyframes sponsorMarquee {
            0% { transform: translateX(0); }
            100% { transform: translateX(-50%); }
          }
        `}</style>
        <div className="mx-auto max-w-7xl space-y-6">
          <div className="text-center">
            <p className="text-sm font-semibold tracking-[0.2em] uppercase text-muted-foreground">
              Trusted By Sponsors
            </p>
          </div>

          <div className="relative">
            <div className="pointer-events-none absolute left-0 top-0 z-10 h-full w-24 bg-gradient-to-r from-[#030821] to-transparent" />
            <div className="pointer-events-none absolute right-0 top-0 z-10 h-full w-24 bg-gradient-to-l from-[#030821] to-transparent" />

            <div className="overflow-hidden">
              <div
                className="flex w-max gap-4 md:gap-6"
                style={{ animation: "sponsorMarquee 24s linear infinite" }}
              >
                {[...sponsors, ...sponsors].map((sponsor, idx) => (
                  <div
                    key={`${sponsor.name}-${idx}`}
                    className="min-w-[180px] md:min-w-[220px] rounded-2xl border border-border bg-background/65 px-5 py-4 flex items-center gap-3"
                  >
                    <div className="h-9 w-9 rounded-full bg-white/95 p-1.5 flex items-center justify-center overflow-hidden">
                      <img
                        src={sponsor.logo}
                        alt={`${sponsor.name} logo`}
                        className="h-full w-full object-contain"
                        loading="lazy"
                      />
                    </div>
                    <span className="text-sm md:text-base font-semibold text-foreground">{sponsor.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section> */}

      <footer className="border-t border-border bg-card px-6 py-10 lg:px-10">
        <div className="mx-auto grid max-w-6xl gap-8 grid-cols-2 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="space-y-4 col-span-2 md:col-span-1">
            <Link to="/" className="inline-flex items-center gap-2">
              <img src={logo} alt="BitDx logo" className="h-10 w-10 rounded-lg shadow-lg shadow-blue-500/20 object-contain" />
              <span className="font-bold text-xl tracking-tight text-foreground">BitDx</span>
            </Link>
            <p className="max-w-sm text-sm leading-6 text-muted-foreground">
              Multi-asset trading, wallet connectivity, copy strategies, and AI tools in one exchange experience.
            </p>
          </div>

          <div>
            <h3 className="mb-4 text-sm font-bold text-foreground">Trade</h3>
            <div className="space-y-3 text-sm text-muted-foreground">
              <Link to="/trade" className="block hover:text-primary transition-colors">Trading Terminal</Link>
              <Link to="/markets" className="block hover:text-primary transition-colors">Markets</Link>
              {/* <Link to="/copy" className="block hover:text-primary transition-colors">Copy Trading</Link> Copy Trading hidden */}
              <Link to="/prop" className="block hover:text-primary transition-colors">Prop Firm</Link>
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm font-bold text-foreground">Products</h3>
            <div className="space-y-3 text-sm text-muted-foreground">
              <Link to="/p2p" className="block hover:text-primary transition-colors">P2P</Link>
              <Link to="/token" className="block hover:text-primary transition-colors">Token</Link>
              <Link to="/sip" className="block hover:text-primary transition-colors">SIP/SWP</Link>
              <Link to="/rewards" className="block hover:text-primary transition-colors">Rewards</Link>
            </div>
          </div>

          <div>
            <h3 className="mb-4 text-sm font-bold text-foreground">Company</h3>
            <div className="space-y-3 text-sm text-muted-foreground">
              <Link to="/profile" className="block hover:text-primary transition-colors">Profile</Link>
              <Link to="/refer" className="block hover:text-primary transition-colors">Refer</Link>
              <Link to="/settings" className="block hover:text-primary transition-colors">Settings</Link>
              <button onClick={() => setWalletOpen(true)} className="block text-left hover:text-primary transition-colors">Connect Wallet</button>
            </div>
          </div>
        </div>

        <div className="mx-auto mt-10 flex max-w-6xl flex-col gap-4 border-t border-border pt-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 BitDx. All rights reserved.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href="#" className="hover:text-primary transition-colors">Terms</a>
            <a href="#" className="hover:text-primary transition-colors">Privacy</a>
            <a href="#" className="hover:text-primary transition-colors">Risk Disclosure</a>
          </div>
        </div>
      </footer>

      <WalletDialog open={walletOpen} onOpenChange={setWalletOpen} onConnected={goTrade} />
      <SwapDialog open={swapOpen} onOpenChange={setSwapOpen} />
    </div>
  );
}

