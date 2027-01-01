import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { productImg, productImages, productPos, rs } from '../api.js';
import Footer from './Footer.jsx';

gsap.registerPlugin(ScrollTrigger);

export default function ShopPage({
  settings,
  categories,
  products,
  paymentMethods = [],
  catSlug,
  productId,
  cartCount,
  onOpenCart,
  onAddToCart,
  onBuyNow,
}) {
  const pageRef = useRef(null);
  const hdRef = useRef(null);
  const inkRef = useRef(null);
  const cartBtnRef = useRef(null);
  const activeImgRef = useRef(null);
  const slideOverRef = useRef(null);

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('0');
  const [qty, setQty] = useState(1);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);
  const [imgIndex, setImgIndex] = useState(0);
  const [prevImgIndex, setPrevImgIndex] = useState(0);
  const [reelIndex, setReelIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [showUp, setShowUp] = useState(false);

  const category = categories.find((c) => c.slug === catSlug);
  const parentCategory = category?.parent_slug
    ? categories.find((c) => c.slug === category.parent_slug)
    : null;
  const topCategories = useMemo(() => categories.filter((c) => !c.parent_slug), [categories]);
  const subcategories = useMemo(
    () => categories.filter((c) => c.parent_slug === catSlug),
    [categories, catSlug]
  );

  const product = productId ? products.find((p) => p.id === productId) : null;
  const gallery = useMemo(() => (product ? productImages(product, categories) : []), [product, categories]);

  // Build cinematic multi-image hero reel for category pages (cover + distinct product/subcat shots)
  const reelFrames = useMemo(() => {
    if (!category || product) return [];
    const seen = new Set();
    const list = [];
    const add = (src) => {
      if (src && !seen.has(src)) {
        seen.add(src);
        list.push(src);
      }
    };
    add(category.img || parentCategory?.img || '');
    const subSlugs = new Set([catSlug, ...subcategories.map((s) => s.slug)]);
    for (const s of subcategories) {
      if (list.length >= 6) break;
      add(s.img);
    }
    for (const p of products) {
      if (list.length >= 6) break;
      if (!subSlugs.has(p.cat)) continue;
      if (p.img) add(p.img);
      if (Array.isArray(p.images)) {
        for (const im of p.images) {
          if (list.length >= 6) break;
          add(im);
        }
      }
    }
    return list;
  }, [category, parentCategory, product, catSlug, subcategories, products]);

  useEffect(() => {
    setSearch('');
    setSort('0');
    setQty(1);
    setSelectedVariantIdx(0);
    setImgIndex(0);
    setPrevImgIndex(0);
    setReelIndex(0);
    if (pageRef.current) pageRef.current.scrollTo({ top: 0, behavior: 'instant' });
  }, [catSlug, productId]);

  // Auto-advance cinematic hero reel like an ambient video
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || product || reelFrames.length <= 1) return;
    const timer = setInterval(() => {
      setReelIndex((prev) => (prev + 1) % reelFrames.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [product, reelFrames.length, catSlug]);

  // Slide-over animation when switching product image (2nd image slides up over 1st)
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!slideOverRef.current || imgIndex === prevImgIndex || still) return;
    const dir = imgIndex > prevImgIndex ? 100 : -100;
    const tween = gsap.fromTo(
      slideOverRef.current,
      { yPercent: dir },
      { yPercent: 0, duration: 0.75, ease: 'power3.inOut', clearProps: 'transform' }
    );
    return () => tween.kill();
  }, [imgIndex, prevImgIndex]);

  // Exact GSAP animations for category & product pages
  useEffect(() => {
    const el = pageRef.current;
    if (!el || !category) return;
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fx = [];

    const moveInk = (target) => {
      if (!target || !inkRef.current) return;
      inkRef.current.style.width = target.offsetWidth + 'px';
      inkRef.current.style.translate = target.offsetLeft + 'px';
    };
    const nowLink = hdRef.current?.querySelector('[aria-current="page"]');
    requestAnimationFrame(() => moveInk(nowLink));

    if (motion) {
      const links = hdRef.current?.querySelectorAll('.links a');
      if (links?.length) {
        fx.push(gsap.from(links, { y: -16, opacity: 0, stagger: 0.06, duration: 0.5, clearProps: 'all' }));
      }
      if (product) {
        const stage = el.querySelector('.gallery-stage');
        if (stage) {
          fx.push(
            gsap
              .timeline()
              .fromTo(stage, { clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0% 0 0 0)', duration: 1.1, ease: 'power4.inOut' })
          );
        }
      } else {
        const shot = el.querySelector('.shot');
        if (shot) {
          fx.push(
            gsap
              .timeline()
              .fromTo(shot, { clipPath: 'inset(45% 0 45% 0)' }, { clipPath: 'inset(0% 0 0% 0)', duration: 1.2, ease: 'power4.inOut' })
          );
        }
      }
      el.querySelectorAll('.details figure').forEach((f, i) => {
        fx.push(
          gsap.from(f, {
            y: 60,
            opacity: 0,
            duration: 0.8,
            delay: (i % 4) * 0.08,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
            scrollTrigger: { trigger: f, scroller: el, start: 'top 95%', once: true },
          })
        );
      });
    }

    return () => {
      fx.forEach((t) => {
        if (t.scrollTrigger) t.scrollTrigger.kill();
        t.kill();
      });
    };
  }, [category, product, catSlug, productId]);

  // Sticky header hide-on-scroll + progress bar + back-to-top
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    let lastY = 0;
    const onScroll = () => {
      const y = el.scrollTop;
      hdRef.current?.classList.toggle('off', y > lastY && y > 200);
      lastY = y;
      const max = el.scrollHeight - el.clientHeight;
      setProgress(max > 0 ? y / max : 0);
      setShowUp(y > 500);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener('scroll', onScroll);
  }, [catSlug, productId]);

  if (!category) return null;

  const activeTopSlug = parentCategory ? parentCategory.slug : category.slug;

  const moveInkTo = (e) => {
    const a = e.currentTarget;
    if (!inkRef.current) return;
    inkRef.current.style.width = a.offsetWidth + 'px';
    inkRef.current.style.translate = a.offsetLeft + 'px';
  };
  const resetInk = () => {
    const now = hdRef.current?.querySelector('[aria-current="page"]');
    if (!now || !inkRef.current) return;
    inkRef.current.style.width = now.offsetWidth + 'px';
    inkRef.current.style.translate = now.offsetLeft + 'px';
  };

  const selectImage = (nextIdx) => {
    if (nextIdx === imgIndex || nextIdx < 0 || nextIdx >= gallery.length) return;
    setPrevImgIndex(imgIndex);
    setImgIndex(nextIdx);
  };

  const variants = product?.variants || [];
  const chosenVariant = variants.length > 0 ? variants[selectedVariantIdx] || variants[0] : null;
  const effectivePrice = product
    ? Math.max(0, product.price + (chosenVariant ? chosenVariant.price_delta : 0))
    : 0;

  // Exact fly-to-cart animation (does NOT open cart)
  const handleAdd = () => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const im = slideOverRef.current || activeImgRef.current;
    const to = cartBtnRef.current;
    if (!still && im && to && hdRef.current) {
      hdRef.current.classList.remove('off');
      hdRef.current.style.transition = 'none';
      const a = im.getBoundingClientRect();
      const z = to.getBoundingClientRect();
      const f = im.cloneNode();
      f.className = 'fly';
      Object.assign(f.style, {
        left: a.left + 'px',
        top: a.top + 'px',
        width: a.width + 'px',
        height: a.height + 'px',
      });
      document.body.append(f);
      gsap.to(f, {
        left: z.left,
        top: z.top,
        width: z.width,
        height: z.height,
        borderRadius: '50%',
        opacity: 0.3,
        duration: 0.9,
        ease: 'power3.inOut',
        onComplete: () => {
          f.remove();
          if (hdRef.current) hdRef.current.style.transition = '';
          gsap.fromTo(to, { scale: 1.35 }, { scale: 1, duration: 0.45, ease: 'power2.out', clearProps: 'scale' });
        },
      });
    }
    onAddToCart(product, qty, chosenVariant);
  };

  const handleZoomMove = (e) => {
    if (e.pointerType === 'touch') return;
    const imgEl = slideOverRef.current || activeImgRef.current;
    if (!imgEl) return;
    const r = e.currentTarget.getBoundingClientRect();
    imgEl.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
    imgEl.style.scale = '1.8';
  };
  const handleZoomLeave = () => {
    if (slideOverRef.current) slideOverRef.current.style.scale = '1';
    if (activeImgRef.current) activeImgRef.current.style.scale = '1';
  };

  // Include products in this category AND its visible subcategories
  const allowedSlugs = new Set([catSlug, ...subcategories.map((s) => s.slug)]);
  const catProducts = products.filter((p) => allowedSlugs.has(p.cat));
  const filtered = catProducts
    .filter((p) => `${p.name} ${p.sku || ''} ${rs(p.price)}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const d = Number(sort);
      return d ? (a.price - b.price) * d : 0;
    });

  const related = product
    ? products.filter((p) => p.cat === product.cat && p.id !== product.id).slice(0, 4)
    : [];

  const heroImg = category.img || parentCategory?.img || '';

  return (
    <>
      <div className="prog" style={{ scale: `${progress} 1` }} />
      <article ref={pageRef} className="page" data-lenis-prevent="">
        <header ref={hdRef} className="hd">
          <a className="mark" href="#top">
            <span className="rj">{settings.site_title_top || 'Rajpoot'}</span>
            <span className="dc">{settings.site_title_bottom || 'Decora'}</span>
          </a>
          <div className="links" onMouseLeave={resetInk}>
            {topCategories.map((c) => (
              <a
                key={c.slug}
                href={`#${c.slug}`}
                aria-current={c.slug === activeTopSlug ? 'page' : undefined}
                onMouseEnter={moveInkTo}
                onFocus={moveInkTo}
              >
                {c.name}
              </a>
            ))}
            <i ref={inkRef} className="ink" />
          </div>
          <button
            ref={cartBtnRef}
            aria-label={`Cart, ${cartCount} items`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenCart();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 8h14l-1 13H6L5 8z" />
              <path d="M8.5 10V7a3.5 3.5 0 017 0v3" />
            </svg>
            <b>{cartCount}</b>
          </button>
        </header>

        {product ? (
          <>
            <div className="crumb">
              {parentCategory && (
                <>
                  <a href={`#${parentCategory.slug}`}>{parentCategory.name}</a> /{' '}
                </>
              )}
              <a href={`#${category.slug}`}>{category.name}</a> / {product.name}
            </div>
            <div className="product">
              <div className="gallery-col">
                <div
                  className="gallery-stage"
                  onPointerMove={handleZoomMove}
                  onPointerLeave={handleZoomLeave}
                >
                  {gallery[prevImgIndex] && (
                    <img
                      ref={activeImgRef}
                      src={gallery[prevImgIndex]}
                      style={{ objectPosition: productPos(product) }}
                      alt={product.name}
                    />
                  )}
                  {gallery[imgIndex] && (
                    <img
                      key={imgIndex}
                      ref={slideOverRef}
                      className="slide-over"
                      src={gallery[imgIndex]}
                      style={{ objectPosition: productPos(product) }}
                      alt={`${product.name} view ${imgIndex + 1}`}
                    />
                  )}
                  {gallery.length > 1 && (
                    <div className="gallery-nav">
                      <button
                        type="button"
                        aria-label="Previous image"
                        onClick={() => selectImage((imgIndex - 1 + gallery.length) % gallery.length)}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        aria-label="Next image"
                        onClick={() => selectImage((imgIndex + 1) % gallery.length)}
                      >
                        ›
                      </button>
                    </div>
                  )}
                </div>

                {gallery.length > 1 && (
                  <div className="thumbs" role="group" aria-label="Product images">
                    {gallery.map((src, i) => (
                      <button
                        key={src + i}
                        type="button"
                        className={i === imgIndex ? 'active' : ''}
                        aria-label={`Show image ${i + 1}`}
                        aria-pressed={i === imgIndex}
                        onClick={() => selectImage(i)}
                      >
                        <img src={src} alt="" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p>
                  {category.name}
                  {product.sku ? ` · SKU ${product.sku}` : ''}
                </p>
                <h2>{product.name}</h2>
                <p>{product.desc}</p>
                <p className="price">{rs(effectivePrice)}</p>
                {product.details && <p className="pre">{product.details}</p>}

                {variants.length > 0 && (
                  <div className="variants">
                    <span>Options</span>
                    <div className="variant-list" role="radiogroup" aria-label="Product variants">
                      {variants.map((v, i) => (
                        <button
                          key={v.label + i}
                          type="button"
                          role="radio"
                          aria-checked={i === selectedVariantIdx}
                          className={`variant-btn ${i === selectedVariantIdx ? 'active' : ''}`}
                          onClick={() => setSelectedVariantIdx(i)}
                        >
                          {v.label}
                          {v.price_delta !== 0
                            ? ` (${v.price_delta > 0 ? '+' : ''}${rs(v.price_delta)})`
                            : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <label>
                  Quantity{' '}
                  <input
                    id="qty"
                    type="number"
                    min="1"
                    max="20"
                    value={qty}
                    onChange={(e) => setQty(Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1)))}
                  />
                </label>
                <p>
                  <button className="cta" onClick={handleAdd}>
                    Add to cart
                  </button>{' '}
                  <button className="cta solid" onClick={() => onBuyNow(product, qty, chosenVariant)}>
                    Buy now
                  </button>
                </p>
              </div>
            </div>

            {related.length > 0 && (
              <section className="related">
                <h3>You may also like</h3>
                <div className="details">
                  {related.map((item) => (
                    <figure
                      key={item.id}
                      tabIndex={0}
                      role="link"
                      onClick={() => (window.location.hash = `${item.cat}/${item.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') window.location.hash = `${item.cat}/${item.id}`;
                      }}
                    >
                      <img
                        src={productImg(item, categories)}
                        style={{ objectPosition: productPos(item) }}
                        alt={item.name}
                      />
                      <figcaption>
                        {item.name}
                        <br />
                        {rs(item.price)}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : (
          <>
            <div className="shot">
              {heroImg && /\.(mp4|webm)$/i.test(heroImg) ? (
                <video className="shot-video" src={heroImg} autoPlay muted loop playsInline />
              ) : (
                reelFrames.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt={i === 0 ? category.name : `${category.name} showcase ${i + 1}`}
                    className={`reel-frame pan-${i % 4} ${i === reelIndex ? 'active' : ''}`}
                  />
                ))
              )}
              <div>
                <h2>{category.name}</h2>
                <p>{category.desc}</p>
              </div>
              {reelFrames.length > 1 && (
                <div className="reel-bars" role="tablist" aria-label="Category gallery reel">
                  {reelFrames.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      role="tab"
                      aria-selected={i === reelIndex}
                      aria-label={`Showcase frame ${i + 1}`}
                      className={i === reelIndex ? 'active' : ''}
                      onClick={() => setReelIndex(i)}
                    >
                      <span />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {parentCategory && (
              <div className="crumb">
                <a href={`#${parentCategory.slug}`}>← Back to {parentCategory.name}</a>
              </div>
            )}

            {subcategories.length > 0 && (
              <section className="substrip">
                <h3>Collections in {category.name}</h3>
                <div className="subgrid">
                  {subcategories.map((sub) => (
                    <div
                      key={sub.slug}
                      className="subcard"
                      role="link"
                      tabIndex={0}
                      onClick={() => (window.location.hash = sub.slug)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') window.location.hash = sub.slug;
                      }}
                    >
                      {(sub.img || heroImg) && <img src={sub.img || heroImg} alt={sub.name} />}
                      <span>{sub.name}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="tools">
              <h3>Shop {category.name.toLowerCase()}</h3>
              <div>
                <input
                  type="search"
                  placeholder="Search"
                  aria-label="Search products"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="0">Featured</option>
                  <option value="1">Price: low to high</option>
                  <option value="-1">Price: high to low</option>
                </select>
              </div>
            </div>

            <div className="details">
              {filtered.length > 0 ? (
                filtered.map((item) => (
                  <figure
                    key={item.id}
                    tabIndex={0}
                    role="link"
                    onClick={() => (window.location.hash = `${item.cat}/${item.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') window.location.hash = `${item.cat}/${item.id}`;
                    }}
                  >
                    <img
                      src={productImg(item, categories)}
                      style={{ objectPosition: productPos(item) }}
                      alt={item.name}
                    />
                    <figcaption>
                      {item.name}
                      <br />
                      {rs(item.price)}
                      {item.sku && <span className="sku-tag">{item.sku}</span>}
                    </figcaption>
                  </figure>
                ))
              ) : (
                <p>No products yet.</p>
              )}
            </div>
          </>
        )}

        <Footer settings={settings} categories={categories} paymentMethods={paymentMethods} />
      </article>

      <button
        className={`up ${showUp ? 'show' : ''}`}
        aria-label="Back to top"
        onClick={() => {
          const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          pageRef.current?.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
        }}
      >
        ↑
      </button>
    </>
  );
}
