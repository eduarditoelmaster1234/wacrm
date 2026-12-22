import { redirect } from 'next/navigation';

// Legacy route kept as a redirect so existing links/bookmarks never
// break after «Agentes de IA» was replaced by «Meta Pixel y CAPI».
export default function AgentsPage() {
  redirect('/meta-capi');
}
