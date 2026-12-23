import { redirect } from 'next/navigation';
import { currentUser } from '../../lib/auth.js';
import { importTargets } from '../../lib/photo-import.js';
import AppHeader from '../components/AppHeader';
import PhotoImport from './PhotoImport';
import PrintWorkspace from './PrintWorkspace';
import {listBatches} from '../../lib/beneficiaries.js';
import {printerEntityIds} from '../../lib/printer-access.js';

export const metadata = { title: 'المطبعة ودفعات الطباعة' };

export default async function PrinterPage({searchParams}) {
  const user = await currentUser();
  if (!user) redirect('/login?next=/printer');
  if (user.role !== 'printer' && user.role !== 'tpa') redirect('/review');
  const params=await searchParams;
  return (
    <main className="min-h-screen bg-[#F4F6F9]">
      <div className="max-w-[1100px] mx-auto px-4 md:px-6 pt-4 pb-10 flex flex-col gap-3">
        <AppHeader user={user} active="/printer" title="المطبعة ودفعات الطباعة"
          subtitle="عرض الدفعات المرسلة وتصدير بياناتها وصورها لبرنامج الطباعة" />
        <PrintWorkspace batches={await listBatches(200,user)} initialBatch={params.batch||null}/>
        <PhotoImport targets={await importTargets(user.role==='printer'?await printerEntityIds(user):null)} canReplace={user.role==='tpa'} />
      </div>
    </main>
  );
}
