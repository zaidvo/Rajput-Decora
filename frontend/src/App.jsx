import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { api } from './api.js';
import LiquidCursor from './components/LiquidCursor.jsx';
import ShopPage from './components/ShopPage.jsx';
import CartDrawer from './components/CartDrawer.jsx';
import AdminPage from './components/AdminPage.jsx';

gsap.registerPlugin(ScrollTrigger);

function parseHash() {
  const raw = window.location.hash.slice(1);
  if (!raw || raw === 'top' || /^s\d+$/.test(raw)) return { cat: '', id: '' };
  const [cat, id] = raw.split('/');
  return { cat: cat || '', id: id || '' };
}

export default function App() {
  const [settings, setSettings] = useState({});
  const [slides, setSlides] = useState([]);
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [route, setRoute] = useState(parseHash);
  const [navOpen, setNavOpen] = useState(false);
  const [cart, setCart] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('rajput-cart')) || [];
    } catch {
      return [];
    }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);
  const [showIntro, setShowIntro] = useState(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return !still && !window.location.hash;
  });

  const navRef = useRef(null);
  const mainRef = useRef(null);
  const lenisRef = useRef(null);

  const loadStorefront = useCallback(async () => {
    try {
      const [s, sl, cats, prods, pms] = await Promise.all([
        api.getSettings(),
        api.getSlides(),
        api.getCategories(),
        api.getProducts(),
        api.getPaymentMethods(),
      ]);
      setSettings(s);
      setSlides(sl);
      setCategories(cats);
      setProducts(prods);
      setPaymentMethods(pms);
      if (s.site_title_top || s.site_title_bottom) {
        document.title = `${s.site_title_top || ''} ${s.site_title_bottom || ''}`.trim();
      }
    } catch (err) {
      console.error('Failed to load storefront:', err);
    }
  }, []);

  useEffect(() => {
    loadStorefront();
  }, [loadStorefront]);

  useEffect(() => {
    try {
      localStorage.setItem('rajput-cart', JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart]);

  useEffect(() => {
    if (!showIntro) return;
    const t = setTimeout(() => setShowIntro(false), 2600);
    return () => clearTimeout(t);
  }, [showIntro]);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      setCartOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setCartOpen(false);
        setNavOpen(false);
      }
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const isAdmin = route.cat === 'admin';
  const isCategory = categories.some((c) => c.slug === route.cat);
  const isOverlayOpen = isAdmin || isCategory;

  useEffect(() => {
    document.body.classList.toggle('inner', isCategory);
    document.body.classList.toggle('adm', isAdmin);
    const lock = isOverlayOpen || cartOpen;
    document.body.style.overflow = lock ? 'hidden' : '';
    if (lenisRef.current) {
      if (lock) lenisRef.current.stop();
      else lenisRef.current.start();
    }
  }, [isCategory, isAdmin, isOverlayOpen, cartOpen]);

  // Exact GSAP ScrollTrigger pinned slide stacking + Lenis smooth scroll
  useEffect(() => {
    if (!slides.length || !mainRef.current) return;
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const main = mainRef.current;
    const slideEls = gsap.utils.toArray('.slide', main);

    let tl;
    let rafFn;
    if (motion && slideEls.length) {
      document.body.classList.add('stage');
      slideEls.forEach((e, i) => gsap.set(e, { zIndex: i + 1, yPercent: i ? 100 : 0 }));
      if (slideEls.length > 1) {
        tl = gsap.timeline({
          scrollTrigger: {
            trigger: main,
            start: 'top top',
            end: () => '+=' + main.offsetHeight * (slideEls.length - 1),
            pin: true,
            scrub: true,
            anticipatePin: 1,
            invalidateOnRefresh: true,
          },
        });
        slideEls.slice(1).forEach((e) => tl.to(e, { yPercent: 0, ease: 'none', duration: 1 }));
      }

      const lenis = new Lenis();
      lenisRef.current = lenis;
      lenis.on('scroll', ScrollTrigger.update);
      rafFn = (t) => lenis.raf(t * 1000);
      gsap.ticker.add(rafFn);
      gsap.ticker.lagSmoothing(0);
    }

    const updateState = () => {
      if (navRef.current) navRef.current.style.top = Math.max(0, 34 - window.scrollY) + 'px';
      if (!slideEls.length) return;
      const h = slideEls[0].offsetHeight || 1;
      const st = document.body.classList.contains('stage');
      const x = window.scrollY / h;
      const cur = Math.min(slideEls.length - 1, Math.round(x));
      setActiveSlide(cur);
      slideEls.forEach((e, i) => {
        e.classList.toggle('on', x > i - 0.95);
        e.classList.toggle('in', x > i - 0.15);
        e.inert = st && i !== cur;
      });
    };

    window.addEventListener('scroll', updateState, { passive: true });
    window.addEventListener('resize', updateState);
    requestAnimationFrame(() => requestAnimationFrame(updateState));

    return () => {
      window.removeEventListener('scroll', updateState);
      window.removeEventListener('resize', updateState);
      if (tl) {
        tl.scrollTrigger?.kill();
        tl.kill();
      }
      if (rafFn) gsap.ticker.remove(rafFn);
      if (lenisRef.current) {
        lenisRef.current.destroy();
        lenisRef.current = null;
      }
      document.body.classList.remove('stage');
    };
  }, [slides]);

  const jumpToSlide = (index) => {
    const slide = mainRef.current?.querySelector('.slide');
    const y = index * (slide ? slide.offsetHeight : window.innerHeight);
    if (lenisRef.current) lenisRef.current.scrollTo(y);
    else window.scrollTo({ top: y, behavior: 'smooth' });
    setNavOpen(false);
  };

  const addToCart = (prod, qty, variant = null, openAfter = false) => {
    const variantLabel = variant?.label || '';
    const unitPrice = Math.max(0, prod.price + (variant ? variant.price_delta : 0));
    const cartKey = variantLabel ? `${prod.id}::${variantLabel}` : prod.id;

    setCart((prev) => {
      const existing = prev.find((x) => x.key === cartKey);
      if (existing) {
        return prev.map((x) =>
          x.key === cartKey
            ? { ...x, q: openAfter ? qty : Math.min(20, x.q + qty), price: unitPrice }
            : x
        );
      }
      return [
        ...prev,
        { key: cartKey, productId: prod.id, variant: variantLabel, q: qty, name: prod.name, price: unitPrice },
      ];
    });
    if (openAfter) setCartOpen(true);
  };

  const changeCartQty = (idx, delta) => {
    setCart((prev) =>
      prev.map((x, i) => (i === idx ? { ...x, q: Math.min(20, Math.max(1, x.q + delta)) } : x))
    );
  };

  const removeCartItem = (idx) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  };

  const topCategories = useMemo(() => categories.filter((c) => !c.parent_slug), [categories]);
  const cartCount = cart.reduce((n, x) => n + x.q, 0);

  return (
    <>
      <nav ref={navRef} className={navOpen ? 'open' : ''}>
        <button aria-label="Menu" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>
          ☰
        </button>
        <a className="logo" href="#top" onClick={() => setNavOpen(false)}>
          <span className="rj">{settings.site_title_top || 'Rajpoot'}</span>
          <span className="dc">{settings.site_title_bottom || 'Decora'}</span>
        </a>
        <a href={settings.contact_email ? `mailto:${settings.contact_email}` : '#top'}>Contact</a>
        <ul>
          {topCategories.map((c) => {
            const subs = categories.filter((sub) => sub.parent_slug === c.slug);
            return (
              <li key={c.slug}>
                <a href={`#${c.slug}`} onClick={() => setNavOpen(false)}>
                  {c.name}
                </a>
                {subs.length > 0 && (
                  <ul className="sub-list">
                    {subs.map((sub) => (
                      <li key={sub.slug}>
                        <a href={`#${sub.slug}`} onClick={() => setNavOpen(false)}>
                          {sub.name}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="bar" id="top">
        <span>{settings.announcement || 'Welcome'}</span>
      </div>

      <main ref={mainRef}>
        {slides.map((s, i) => {
          const Heading = i === 0 ? 'h1' : 'h2';
          const titleLines = String(s.title || '').split('\n');
          return (
            <section
              key={s.id}
              className={`slide ${s.pos || 'tl'}`}
              id={`s${i}`}
              onClick={() => {
                if (s.category_slug) window.location.hash = s.category_slug;
              }}
            >
              <img src={s.img} alt={s.title} />
              <div>
                <Heading>
                  {titleLines.map((line, li) => (
                    <span className="ln" key={li}>
                      <span>{line}</span>
                    </span>
                  ))}
                </Heading>
                {s.subtitle && <p>{s.subtitle}</p>}
                {s.category_slug && (
                  <button
                    className="cta"
                    onClick={(e) => {
                      e.stopPropagation();
                      window.location.hash = s.category_slug;
                    }}
                  >
                    {s.cta_label || `View ${s.title.toLowerCase()}`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </main>

      {isCategory && (
        <ShopPage
          settings={settings}
          categories={categories}
          products={products}
          paymentMethods={paymentMethods}
          catSlug={route.cat}
          productId={route.id}
          cartCount={cartCount}
          onOpenCart={() => setCartOpen((v) => !v)}
          onAddToCart={(prod, q, variant) => addToCart(prod, q, variant, false)}
          onBuyNow={(prod, q, variant) => addToCart(prod, q, variant, true)}
        />
      )}

      {isAdmin && <AdminPage onStorefrontChange={loadStorefront} />}

      <button
        className="bag"
        aria-label={`Cart, ${cartCount} items`}
        onClick={() => setCartOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 8h14l-1 13H6L5 8z" />
          <path d="M8.5 10V7a3.5 3.5 0 017 0v3" />
        </svg>
        <b>{cartCount}</b>
      </button>

      <CartDrawer
        open={cartOpen}
        cart={cart}
        products={products}
        categories={categories}
        paymentMethods={paymentMethods}
        onClose={() => setCartOpen(false)}
        onChangeQty={changeCartQty}
        onRemove={removeCartItem}
        onClearCart={() => setCart([])}
      />

      {showIntro && (
        <div className="intro" aria-hidden="true">
          <span className="rj">{settings.site_title_top || 'Rajpoot'}</span>
          <span className="dc">{settings.site_title_bottom || 'Decora'}</span>
        </div>
      )}

      <div className="dots">
        {slides.map((s, i) => (
          <button
            key={s.id}
            aria-label={`Go to ${s.title}`}
            className={i === activeSlide ? 'now' : ''}
            onClick={() => jumpToSlide(i)}
          />
        ))}
      </div>

      <LiquidCursor />
    </>
  );
}
