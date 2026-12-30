import {NextResponse} from 'next/server';
import {requireUser,actorName} from '../../../../lib/auth.js';
import {listBatches} from '../../../../lib/beneficiaries.js';
import {previewHandoff,commitHandoff,handoffBatch} from '../../../../lib/print-handoff.js';
import {assertPrinterBatch} from '../../../../lib/printer-access.js';

const headers={'Cache-Control':'no-store'};
export async function GET(request){
  try{
    const user=await requireUser(['tpa','printer']);
    const params=new URL(request.url).searchParams;
    let data;
    if(params.has('preview')){
      if(user.role!=='tpa')return NextResponse.json({error:'المعاينة قبل الترحيل للمدير فقط.'},{status:403,headers});
      data={preview:await previewHandoff(params.get('entity'))};
    }else if(params.has('batch')){await assertPrinterBatch(user,params.get('batch'));data={batch:await handoffBatch(params.get('batch'))};}
    else data={batches:await listBatches(200,user)};
    return NextResponse.json(data,{headers});
  }catch(e){return NextResponse.json({error:e.status?e.message:'تعذر تحميل دفعات الطباعة.'},{status:e.status||500,headers});}
}
export async function POST(request){
  try{
    const user=await requireUser(['tpa']);
    const input=await request.json();
    if(input.preview)return NextResponse.json({preview:await previewHandoff(input.entityId,{ids:input.ids??null})},{headers});
    const batch=await commitHandoff(input.entityId,input.token,actorName(user),{printerUserId:input.printerUserId,ids:input.ids??null});
    return NextResponse.json({batch},{headers});
  }catch(e){return NextResponse.json({error:e.status?e.message:'تعذر ترحيل الدفعة. لم تُرسل دفعة جزئية.'},{status:e.status||500,headers});}
}
