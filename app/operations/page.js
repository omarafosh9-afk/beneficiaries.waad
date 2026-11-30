import { redirect } from 'next/navigation';
import { currentUser } from '../../lib/auth.js';
import { listOperations } from '../../lib/operations.js';
import { listEntities } from '../../lib/entities.js';
import AppHeader from '../components/AppHeader';
import OperationsClient from './OperationsClient';

export const metadata = { title: 'سجل العمليات' };

export default async function OperationsPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/operations');
  if (user.role !== 'tpa') redirect('/review');
  const entities = (await listEntities()).map((e) => ({ id: e.id, name: e.name }));
  return (
    <main className="min-h-screen bg-[#F4F6F9]">
      <div className="max-w-[1100px] mx-auto px-4 md:px-6 pt-4 pb-10 flex flex-col gap-3">
        <AppHeader user={user} active="/operations" title="سجل العمليات"
          subtitle="كل تعديل أو عملية جماعية تُحفظ بقيمها قبل وبعد؛ يمكن عرض تفاصيلها والتراجع عنها" />
        <OperationsClient initial={await listOperations()} entities={entities} />
      </div>
    </main>
  );
}
