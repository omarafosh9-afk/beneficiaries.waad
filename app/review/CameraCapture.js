'use client';
// زر «التقاط من الكاميرا»: يفتح الكاميرا داخل نافذة، وعند الالتقاط يُسلَّم ملف JPEG إلى onCapture.
// يحتاج اتصالًا آمنًا (https) وإذنًا من المتصفح؛ إن لم يتوفر تُعرض رسالة ويبقى «رفع صورة» متاحًا.
import { useEffect, useRef, useState } from 'react';
import { Icon, btn } from './ui';

export default function CameraCapture({ onCapture, label = 'التقاط من الكاميرا' }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  function stop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setReady(false);
  }
  function close() {
    stop();
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return undefined;
    let dead = false;
    (async () => {
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('الكاميرا غير متاحة في هذا المتصفح أو الاتصال غير آمن (https). استخدم «رفع صورة».');
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
        if (dead) return s.getTracks().forEach((t) => t.stop());
        streamRef.current = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          await v.play().catch(() => {});
          setReady(true);
        }
      } catch (e) {
        setError(e?.name === 'NotAllowedError' ? 'لم تُمنح صلاحية الكاميرا. اسمح بها من إعدادات المتصفح ثم أعد المحاولة.' : e?.name === 'NotFoundError' ? 'لا توجد كاميرا في هذا الجهاز.' : 'تعذر تشغيل الكاميرا.');
      }
    })();
    return () => {
      dead = true;
      stop();
    };
  }, [open]);

  function snap() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((b) => {
      if (!b) return setError('تعذر التقاط الصورة.');
      onCapture(new File([b], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      close();
    }, 'image/jpeg', 0.92);
  }

  return (
    <>
      <button type="button" className={btn.ghost} onClick={() => setOpen(true)}><Icon name="camera" size={16} />{label}</button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-[rgba(16,24,40,0.7)] flex items-center justify-center p-4" onClick={(e) => e.target === e.currentTarget && close()}>
          <div role="dialog" aria-modal="true" aria-label="التقاط صورة" className="w-full max-w-[460px] bg-white rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <b>التقاط صورة بالكاميرا</b>
              <button type="button" onClick={close} aria-label="إغلاق" className={`${btn.ghost} w-11 justify-center px-0`}><Icon name="x" size={20} /></button>
            </div>
            {error ? (
              <p role="alert" className="m-0 text-[#B42318] font-semibold">{error}</p>
            ) : (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video ref={videoRef} playsInline muted className="w-full max-h-[60vh] rounded-xl bg-black object-contain" />
            )}
            <div className="flex gap-2">
              {!error && <button type="button" disabled={!ready} onClick={snap} className={btn.primary}><Icon name="camera" size={16} />التقاط</button>}
              <button type="button" onClick={close} className={btn.ghost}>إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
