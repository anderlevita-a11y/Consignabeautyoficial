import React, { useEffect, useState } from 'react';
import { X, Loader2, DollarSign, CheckCircle2 } from 'lucide-react';
import { format } from 'date-fns';
import { supabase } from '../lib/supabase';
import { Bag } from '../types';
import { cn, formatError, formatMoney, formatMoneyInput, parseMoney } from '../lib/utils';
import { useNotifications } from './NotificationCenter';

/** Saldo devedor de uma sacola acertada (nunca negativo, arredondado em centavos). */
export function getBagDebt(bag: Pick<Bag, 'status' | 'total_value' | 'received_amount'>): number {
  if (bag.status !== 'closed') return 0;
  const debt = Math.round(((bag.total_value || 0) - (bag.received_amount || 0)) * 100) / 100;
  return debt > 0 ? debt : 0;
}

interface CampaignPaymentModalProps {
  bag: Bag;
  onClose: () => void;
  onSaved: () => void;
}

export function CampaignPaymentModal({ bag, onClose, onSaved }: CampaignPaymentModalProps) {
  const { addNotification } = useNotifications();
  const debt = getBagDebt(bag);
  const [amount, setAmount] = useState(formatMoney(debt));
  const [sendReceipt, setSendReceipt] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAmount(formatMoney(getBagDebt(bag)));
  }, [bag.id]);

  const numericAmount = parseMoney(amount);
  const remainingAfter = Math.max(0, Math.round((debt - numericAmount) * 100) / 100);
  const exceeds = numericAmount - debt > 0.005;
  const bagNumber = bag.bag_number.replace(/\D/g, '');

  const handleConfirm = async () => {
    if (numericAmount <= 0) {
      addNotification({ type: 'warning', title: 'Valor inválido', message: 'Informe um valor maior que zero.' });
      return;
    }

    setSaving(true);
    try {
      // Busca o valor atual no banco para não sobrescrever um pagamento lançado em outro aparelho
      const { data: current, error: fetchError } = await supabase
        .from('bags')
        .select('total_value, received_amount, status')
        .eq('id', bag.id)
        .single();
      if (fetchError) throw fetchError;

      const currentDebt = getBagDebt(current as Bag);
      if (currentDebt <= 0) {
        addNotification({ type: 'info', title: 'Sacola já quitada', message: `A sacola #${bagNumber} já está totalmente paga.` });
        onSaved();
        return;
      }
      if (numericAmount - currentDebt > 0.005) {
        addNotification({
          type: 'warning',
          title: 'Valor acima do débito',
          message: `O débito atual desta sacola é R$ ${formatMoney(currentDebt)}.`
        });
        setAmount(formatMoney(currentDebt));
        return;
      }

      const totalValue = Number(current.total_value || 0);
      const newReceived = Math.round((Number(current.received_amount || 0) + numericAmount) * 100) / 100;
      const paymentStatus = newReceived >= totalValue - 0.005 ? 'paid' : 'partial';

      const { error } = await supabase
        .from('bags')
        .update({ received_amount: newReceived, payment_status: paymentStatus })
        .eq('id', bag.id);
      if (error) throw error;

      const newDebt = Math.max(0, Math.round((totalValue - newReceived) * 100) / 100);

      addNotification({
        type: 'success',
        title: paymentStatus === 'paid' ? 'Nota quitada!' : 'Pagamento lançado',
        message: paymentStatus === 'paid'
          ? `Sacola #${bagNumber} totalmente paga (R$ ${formatMoney(totalValue)}).`
          : `R$ ${formatMoney(numericAmount)} recebido. Restam R$ ${formatMoney(newDebt)}.`
      });

      if (sendReceipt) {
        const customerName = bag.customer?.nome || 'Cliente';
        let message = `*Comprovante de Pagamento*\n`;
        message += `Cliente: ${customerName}\n`;
        message += `Sacola: #${bagNumber}\n`;
        message += `Data: ${format(new Date(), 'dd/MM/yyyy HH:mm')}\n\n`;
        message += `Valor da Nota: R$ ${formatMoney(totalValue)}\n`;
        message += `Valor Recebido: *R$ ${formatMoney(numericAmount)}*\n`;
        message += `Total Pago: R$ ${formatMoney(newReceived)}\n`;
        message += newDebt > 0 ? `Saldo Devedor: R$ ${formatMoney(newDebt)}\n` : `*Nota Quitada!* 🎉\n`;
        message += `\nObrigado pela preferência!`;

        const phone = (bag.customer?.whatsapp || '').replace(/\D/g, '');
        const target = phone.length >= 10 ? (phone.length <= 11 ? `55${phone}` : phone) : '';
        window.open(`https://wa.me/${target}?text=${encodeURIComponent(message)}`, '_blank');
      }

      onSaved();
    } catch (err) {
      console.error('Erro ao lançar pagamento:', err);
      addNotification({ type: 'error', title: 'Erro ao lançar pagamento', message: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-white w-full max-w-md rounded-2xl border border-zinc-200 shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-zinc-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600">
              <DollarSign className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-zinc-800">Lançar Pagamento</h3>
              <p className="text-xs text-zinc-500">Sacola #{bagNumber} • {bag.customer?.nome || 'Sem Cliente'}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-zinc-100 rounded-lg text-zinc-400" aria-label="Fechar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-zinc-50 border border-zinc-100 rounded-xl p-3">
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Nota</p>
              <p className="text-sm font-bold text-zinc-800">R$ {formatMoney(bag.total_value || 0)}</p>
            </div>
            <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3">
              <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Pago</p>
              <p className="text-sm font-bold text-emerald-700">R$ {formatMoney(bag.received_amount || 0)}</p>
            </div>
            <div className="bg-red-50 border border-red-100 rounded-xl p-3">
              <p className="text-[10px] font-bold text-red-500 uppercase tracking-wider">Débito</p>
              <p className="text-sm font-bold text-red-600">R$ {formatMoney(debt)}</p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="campaign-payment-amount" className="text-xs font-bold text-zinc-500 uppercase tracking-widest">
                Valor recebido
              </label>
              <button
                type="button"
                onClick={() => setAmount(formatMoney(debt))}
                className="text-[11px] font-bold text-emerald-600 hover:text-emerald-700"
              >
                Quitar tudo
              </button>
            </div>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-zinc-400">R$</span>
              <input
                id="campaign-payment-amount"
                type="text"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(formatMoneyInput(e.target.value))}
                onFocus={(e) => e.target.select()}
                className={cn(
                  'w-full bg-zinc-50 border rounded-xl pl-11 pr-4 py-3 text-lg font-bold text-zinc-800 outline-none transition-colors',
                  exceeds ? 'border-red-300 focus:border-red-500' : 'border-zinc-200 focus:border-emerald-500'
                )}
              />
            </div>
            {exceeds ? (
              <p className="text-xs font-semibold text-red-600">O valor não pode ser maior que o débito (R$ {formatMoney(debt)}).</p>
            ) : numericAmount > 0 && (
              <p className={cn('text-xs font-semibold', remainingAfter > 0 ? 'text-red-600' : 'text-emerald-600')}>
                {remainingAfter > 0
                  ? `Após este pagamento ainda restarão R$ ${formatMoney(remainingAfter)}.`
                  : 'Este pagamento quita a nota.'}
              </p>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm text-zinc-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sendReceipt}
              onChange={(e) => setSendReceipt(e.target.checked)}
              className="w-4 h-4 accent-emerald-600"
            />
            Enviar comprovante por WhatsApp
          </label>
        </div>

        <div className="p-6 border-t border-zinc-100 flex gap-3">
          <button
            onClick={onClose}
            disabled={saving}
            className="flex-1 py-3 rounded-xl font-bold text-zinc-500 hover:bg-zinc-100 transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirm}
            disabled={saving || exceeds || numericAmount <= 0}
            className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold shadow-lg shadow-emerald-500/20 transition-all flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
