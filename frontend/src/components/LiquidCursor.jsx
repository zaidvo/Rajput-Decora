import { useEffect, useRef } from 'react';
import gsap from 'gsap';

export default function LiquidCursor() {
  const tailRef = useRef(null);
  const headRef = useRef(null);

  useEffect(() => {
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fine = window.matchMedia('(hover:hover) and (pointer:fine)').matches;
    if (!motion || !fine || !tailRef.current || !headRef.current) return;

    const tail = tailRef.current;
    const head = headRef.current;
    const els = [tail, head];

    const follow = (el, t) => ({
      x: gsap.quickTo(el, 'x', { duration: t, ease: 'power3' }),
      y: gsap.quickTo(el, 'y', { duration: t, ease: 'power3' }),
    });
    const fh = follow(head, 0.22);
    const ft = follow(tail, 0.55);

    const st = { r: 10.5, amp: 1, ripple: 0, squash: 1 };
    const shape = [1.12, 0.93, 1.02, 0.88, 1.08, 0.97, 0.9, 1.04];

    const path = (r, time, wob) => {
      const q = shape.map((k, i) => {
        const a = (i * Math.PI) / 4;
        const R =
          r *
          (k +
            Math.sin(time * 2.1 + i * 1.7) * 0.06 * wob +
            Math.sin(time * 9 - i * 1.57) * 0.16 * st.ripple);
        return [Math.cos(a) * R, Math.sin(a) * R];
      });
      const at = (i) => q[(i + 8) % 8];
      return (
        'M' +
        at(0) +
        q
          .map((_, i) => {
            const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
            return (
              'C' +
              [
                p1[0] + (p2[0] - p0[0]) / 6,
                p1[1] + (p2[1] - p0[1]) / 6,
                p2[0] - (p3[0] - p1[0]) / 6,
                p2[1] - (p3[1] - p1[1]) / 6,
                ...p2,
              ]
            );
          })
          .join('') +
        'Z'
      );
    };

    let mx = 0,
      my = 0,
      px = 0,
      py = 0,
      ang = 0,
      speed = 0,
      on = false,
      zone = null,
      hit = null,
      rest = null,
      ox = 0,
      oy = 0;

    const draw = (time) => {
      const x = gsap.getProperty(head, 'x');
      const y = gsap.getProperty(head, 'y');
      const vx = x - px;
      const vy = y - py;
      px = x;
      py = y;
      const v = Math.hypot(vx, vy);
      speed += (Math.min(v / 40, 0.55) - speed) * 0.15;
      if (v > 0.5) ang = (Math.atan2(vy, vx) * 180) / Math.PI;
      const wob = st.amp + speed * 4;
      [
        [tail, 0.6],
        [head, 1],
      ].forEach(([el, k], i) => {
        el.firstChild.setAttribute(
          'transform',
          `rotate(${ang}) scale(${(1 + speed) * st.squash} ${(1 - speed * 0.45) / st.squash}) rotate(${-ang})`
        );
        el.firstChild.setAttribute('d', path(st.r * k, time + i * 1.3, wob));
      });
    };

    const show = (v) => {
      if (v === on) return;
      on = v;
      gsap.to(els, { opacity: v ? 1 : 0, duration: 0.25, overwrite: 'auto' });
      if (v) gsap.ticker.add(draw);
      else gsap.ticker.remove(draw);
    };

    const hover = (t) => {
      if (!t || !t.closest) return;
      const btn = t.closest('button,a');
      const slide = t.closest('.slide');
      const image = !btn && (slide || t.closest('img'));
      if ((btn || image) !== hit) {
        hit = btn || image;
        gsap.to(st, { r: btn ? 12 : 10.5, amp: image ? 1.6 : 1, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
        if (btn) gsap.fromTo(st, { squash: 0.75 }, { squash: 1, duration: 0.7, ease: 'sine.out' });
        else st.squash = 1;
      }
      if (slide && slide !== zone) {
        zone = slide;
        if (slide.id !== 's0') gsap.fromTo(st, { ripple: 1 }, { ripple: 0, duration: 1.1, ease: 'power2.out' });
      }
    };

    const grow = (r) => gsap.to(st, { r, duration: 0.55, ease: 'power3.out', overwrite: 'auto' });

    const onMove = (e) => {
      if (e.pointerType === 'touch') {
        document.documentElement.classList.remove('liquid');
        return show(false);
      }
      mx = e.clientX;
      my = e.clientY;
      document.documentElement.classList.add('liquid');
      if (!on) {
        gsap.set(els, { x: mx, y: my });
        px = mx;
        py = my;
      }
      fh.x(mx);
      fh.y(my);
      ft.x(mx);
      ft.y(my);
      show(true);
      hover(e.target);
      if (Math.hypot(mx - ox, my - oy) > 3) {
        ox = mx;
        oy = my;
        clearTimeout(rest);
        if (e.target?.closest && !e.target.closest('button,a') && e.target.closest('.slide,img')) {
          grow(10.5);
          rest = setTimeout(() => grow(30), 220);
        }
      } else if (e.target?.closest?.('button,a')) {
        clearTimeout(rest);
      }
    };

    const onScroll = () => {
      if (!on) return;
      clearTimeout(rest);
      grow(10.5);
      rest = setTimeout(() => {
        const t = document.elementFromPoint(mx, my);
        if (t && !t.closest('button,a') && t.closest('.slide,img')) grow(30);
      }, 220);
      const t = document.elementFromPoint(mx, my);
      if (t) hover(t);
    };

    const onLeave = () => show(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);

    return () => {
      clearTimeout(rest);
      gsap.ticker.remove(draw);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', onScroll);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.documentElement.classList.remove('liquid');
    };
  }, []);

  return (
    <>
      <svg ref={tailRef} className="blob" viewBox="-50 -50 100 100" aria-hidden="true">
        <path fillOpacity="0.4" />
      </svg>
      <svg ref={headRef} className="blob" viewBox="-50 -50 100 100" aria-hidden="true">
        <path fillOpacity="0.9" />
      </svg>
    </>
  );
}
