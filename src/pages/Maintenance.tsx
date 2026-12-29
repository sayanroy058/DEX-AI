const Maintenance = () => (
  <main className="flex min-h-screen items-center justify-center bg-white px-6 py-12 text-center text-slate-900">
    <section className="flex w-full max-w-xl flex-col items-center">
      <a href="https://www.alpha.net.bd/" aria-label="Alpha Net" className="mb-12 inline-flex min-h-16 items-center">
        <img
          src="https://www.alpha.net.bd/Content/img/brand-logo.svg"
          alt="Alpha Net"
          className="h-16 w-auto max-w-[260px] object-contain"
        />
      </a>
      <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-blue-100 bg-blue-50" aria-hidden="true">
        <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-blue-200 border-t-[#0875bd]" />
      </div>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">We’ll be back soon</h1>
      <p className="mt-5 max-w-lg text-base leading-7 text-slate-600 sm:text-lg">
        AlphaNet service is currently down for maintenance. We’ll restore it as soon as maintenance is complete.
      </p>
      <p className="mt-4 text-sm text-slate-500">We’re sorry for the inconvenience.</p>
    </section>
  </main>
);

export default Maintenance;
