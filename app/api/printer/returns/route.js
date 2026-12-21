// ملف المطبوع: GET ?batch=ID → قالب xlsx للدفعة. POST ?batch=ID (جسم الطلب = الملف) → معاينة،
// ومع &commit=1&token=… → تسجيل الطباعة. المطبعة تصل لدفعاتها فقط.
import {NextResponse} from 'next/server';
import {requireUser,actorName} from '../../../../lib/auth.js';
import {assertPrinterBatch} from '../../../../lib/printer-access.js';
import {printReturnTemplate,previewPrintReturn,commitPrintReturn} from '../../../../lib/print-return.js';

const headers={'Cache-Control':'no-store'};
const errorOf=(e,fallback)=>NextResponse.json({error:e.status?e.message:fallback},{status:e.status||500,headers});

export async function GET(request){
  try{
    const user=await requireUser(['tpa','printer']);
    const batch=new URL(request.url).searchParams.get('batch');
    await assertPrinterBatch(user,batch);
    const t=await printReturnTemplate(batch);
    return new NextResponse(t.buffer,{headers:{...headers,'Content-Type':t.contentType,'Content-Disposition':`attachment; filename="${t.filename}"`}});
  }catch(e){return errorOf(e,'تعذر تجهيز القالب.');}
}

export async function POST(request){
  try{
    const user=await requireUser(['tpa','printer']);
    const params=new URL(request.url).searchParams,batch=params.get('batch');
    await assertPrinterBatch(user,batch);
    const buffer=Buffer.from(await request.arrayBuffer());
    if(params.get('commit')==='1')return NextResponse.json({result:await commitPrintReturn(batch,buffer,params.get('token'),actorName(user))},{headers});
    return NextResponse.json({preview:await previewPrintReturn(batch,buffer)},{headers});
  }catch(e){return errorOf(e,'تعذر معالجة ملف المطبوع.');}
}
