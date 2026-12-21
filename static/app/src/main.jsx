import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import './styles.css';
import PortalCreate from './PortalCreate.jsx';
import PortalDetail from './PortalDetail.jsx';
import IssuePanel from './IssuePanel.jsx';
import Ledger from './Ledger.jsx';
import Admin from './Admin.jsx';
import { Msg, Spin } from './ui.jsx';

const SCREENS = {
  'jiraServiceManagement:portalRequestCreatePropertyPanel': PortalCreate,
  'jiraServiceManagement:portalRequestDetailPanel': PortalDetail,
  'jira:issuePanel': IssuePanel,
  'jira:projectPage': Ledger,
  'jira:adminPage': Admin,
};

function App() {
  const [ctx, setCtx] = useState(null);
  useEffect(() => { view.getContext().then(setCtx); }, []);
  if (!ctx) return <div className="wrap"><Spin /></div>;
  const Screen = SCREENS[ctx.extension?.type];
  return Screen ? <Screen ctx={ctx} /> : <Msg tone="bad">Unknown module: {ctx.extension?.type}</Msg>;
}

view.theme.enable().catch(() => {}).finally(() => createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>));
