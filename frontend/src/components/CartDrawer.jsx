import { useEffect, useState } from 'react';
import { api, productImg, productPos, rs } from '../api.js';

export default function CartDrawer({
  open,
  cart,
  products,
  categories,
  paymentMethods = [],
  onClose,
  onChangeQty,
  onRemove,
  onClearCart,
}) {
  const [showCheckout, setShowCheckout] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState('');
  const [form, setForm] = useState({ customer_name: '', phone: '', email: '', city: '', address: '', notes: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(null);

  useEffect(() => {
    if (paymentMethods.length > 0 && !paymentMethods.some((m) => m.name === selectedPayment)) {
      setSelectedPayment(paymentMethods[0].name);
    }
  }, [paymentMethods, selectedPayment]);

  if (!open) return null;

  const activeMethod =
    paymentMethods.find((m) => m.name === selectedPayment) ||
    paymentMethods[0] || { name: 'Cash on Delivery', instructions: '' };

  const total = cart.reduce((sum, x) => sum + x.price * x.q, 0);
  const count = cart.reduce((sum, x) => sum + x.q, 0);

  const handleClose = () => {
    setConfirmed(null);
    setShowCheckout(false);
    setError('');
    onClose();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const order = await api.createOrder({
        ...form,
        payment_method: activeMethod.name,
        items: cart.map((x) => ({ id: x.productId || x.key, variant: x.variant || '', q: x.q })),
      });
      setConfirmed(order);
      onClearCart();
      setForm({ customer_name: '', phone: '', email: '', city: '', address: '', notes: '' });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside className="panel" data-lenis-prevent="" role="dialog" aria-modal="true" aria-label="Shopping cart">
      <div className="cartwrap">
        <div className="carthead">
          <h2>
            Your cart <small>({count})</small>
          </h2>
          <button className="x" onClick={handleClose}>
            Continue shopping ✕
          </button>
        </div>

        {confirmed ? (
          <div className="order-done">
            <h3>Thank you for your order</h3>
            <p>
              Order <strong>#{confirmed.id}</strong> has been received ({rs(confirmed.total)}).
            </p>
            <p>Payment method: {confirmed.payment_method || activeMethod.name}. We will contact you shortly to confirm delivery.</p>
            <button className="go" style={{ width: 'auto', display: 'inline-block' }} onClick={handleClose}>
              Back to collection
            </button>
          </div>
        ) : cart.length > 0 ? (
          <div className="cartgrid">
            <ul className="lines">
              {cart.map((item, i) => {
                const prod = products.find((p) => p.id === (item.productId || item.key));
                return (
                  <li key={item.key}>
                    {prod ? (
                      <img
                        src={productImg(prod, categories)}
                        style={{ objectPosition: productPos(prod) }}
                        alt={item.name}
                      />
                    ) : (
                      <span />
                    )}
                    <div>
                      <b>{item.name}</b>
                      {item.variant && <p>Option: {item.variant}</p>}
                      <p>{rs(item.price)} each</p>
                      <div className="step">
                        <button aria-label="Decrease quantity" onClick={() => onChangeQty(i, -1)}>
                          −
                        </button>
                        <span>{item.q}</span>
                        <button aria-label="Increase quantity" onClick={() => onChangeQty(i, 1)}>
                          +
                        </button>
                      </div>
                      <button className="rm" onClick={() => onRemove(i)}>
                        Remove
                      </button>
                    </div>
                    <strong>{rs(item.price * item.q)}</strong>
                  </li>
                );
              })}
            </ul>

            <aside className="sum">
              <h3>Order summary</h3>
              <p>
                <span>Subtotal</span>
                <span>{rs(total)}</span>
              </p>
              <p>
                <span>Payment</span>
                <span>{activeMethod.name}</span>
              </p>
              <p>
                <span>Delivery</span>
                <span>Confirmed on call</span>
              </p>
              <p className="tot">
                <span>Total before delivery</span>
                <span>{rs(total)}</span>
              </p>

              {!showCheckout ? (
                <button className="go" onClick={() => setShowCheckout(true)}>
                  Proceed to checkout
                </button>
              ) : (
                <form className="checkout-form" onSubmit={handleSubmit}>
                  <div className="pay-methods" role="radiogroup" aria-label="Payment method">
                    <span className="pay-label">Payment method</span>
                    <div className="pay-grid">
                      {(paymentMethods.length > 0 ? paymentMethods : [activeMethod]).map((m) => (
                        <label key={m.id || m.name} className={`pay-opt ${activeMethod.name === m.name ? 'active' : ''}`}>
                          <input
                            type="radio"
                            name="payment_method"
                            value={m.name}
                            checked={activeMethod.name === m.name}
                            onChange={() => setSelectedPayment(m.name)}
                          />
                          <span>{m.name}</span>
                        </label>
                      ))}
                    </div>
                    {activeMethod.instructions && <p className="pay-note">{activeMethod.instructions}</p>}
                  </div>
                  <div className="checkout-row">
                    <input
                      required
                      placeholder="Full name"
                      value={form.customer_name}
                      onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                    />
                    <input
                      required
                      placeholder="Phone / WhatsApp number"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    />
                  </div>
                  <div className="checkout-row">
                    <input
                      type="email"
                      placeholder="Email (optional)"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                    <input
                      placeholder="City"
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                    />
                  </div>
                  <textarea
                    required
                    rows={2}
                    placeholder="Delivery address"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                  />
                  <textarea
                    rows={2}
                    placeholder="Order notes / Transaction ID (optional)"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                  {error && <p className="checkout-err">{error}</p>}
                  <button className="go" type="submit" disabled={submitting}>
                    {submitting ? 'Placing order...' : `Place order (${activeMethod.name})`}
                  </button>
                </form>
              )}
            </aside>
          </div>
        ) : (
          <div className="empty">
            <p>Your cart is empty.</p>
            <button className="go" onClick={handleClose}>
              Browse the collection
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
