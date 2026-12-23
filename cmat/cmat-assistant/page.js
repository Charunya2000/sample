


import { validateUserAccess } from '@/app/services/userAccessService';
import { notFound } from 'next/navigation';
import CMATStudio from '../cmatStudio'

export const dynamic = 'force-dynamic';

export default async function Page() {
  const userAssistant = await validateUserAccess('cmat', 'cmat-assistant');
  if (!userAssistant) notFound();

  return <CMATStudio />;
}
