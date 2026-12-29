const Maintenance = () => (
  <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07111f] px-6 py-12 text-center text-white">
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(34,211,238,0.14),_transparent_55%)]" />
    <section className="relative z-10 flex w-full max-w-xl flex-col items-center">
      <img src="/logo.png" alt="Alpha Net" className="mb-12 h-auto max-h-24 w-auto max-w-[240px] object-contain" />
      <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-cyan-300/20 bg-cyan-300/10" aria-hidden="true">
        <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-cyan-100/20 border-t-cyan-300" />
      </div>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.28em] text-cyan-300">Alpha Net</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">We’ll be back soon</h1>
      <p className="mt-5 max-w-lg text-base leading-7 text-slate-300 sm:text-lg">
        This service is currently down for maintenance. We’ll restore it as soon as maintenance is complete.
      </p>
      <p className="mt-4 text-sm text-slate-400">We’re sorry for the inconvenience.</p>
    </section>
  </main>
);

export default Maintenance;
