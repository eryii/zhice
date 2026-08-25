/* 工小策 · 图标登记表
 *
 * 全站不用 emoji 当图标：emoji 在 Windows / macOS / 投影仪上渲染差异极大，
 * 字重和基线也对不齐，放在银行系统里显得轻佻。统一走 antd 的线性图标，
 * 需要色彩语义时由外部传 style，图标本身保持单色。
 */
import {
  DashboardOutlined, RiseOutlined, AlertOutlined, ProfileOutlined, InboxOutlined,
  ApartmentOutlined, PartitionOutlined, ExperimentOutlined, BarChartOutlined,
  SafetyCertificateOutlined, AppstoreOutlined, FieldTimeOutlined, HistoryOutlined,
  FileProtectOutlined, SettingOutlined, MobileOutlined, NodeIndexOutlined,
  FilterOutlined, DatabaseOutlined, BulbOutlined, AimOutlined, AuditOutlined,
  SendOutlined, PushpinOutlined, MailOutlined, NotificationOutlined, FileTextOutlined,
  UserOutlined, SafetyOutlined, BankOutlined, BuildOutlined, ToolOutlined,
  PlayCircleOutlined, ReloadOutlined, DeleteOutlined, LikeOutlined, DislikeOutlined,
  LinkOutlined, PauseCircleOutlined, ThunderboltOutlined, SearchOutlined,
  StopOutlined, ForwardOutlined, CheckCircleOutlined, WarningOutlined,
  ExclamationCircleOutlined, VideoCameraOutlined, BgColorsOutlined, ApiOutlined,
  LockOutlined, InfoCircleOutlined, ExportOutlined, PlusOutlined, TeamOutlined,
  FundProjectionScreenOutlined,
} from '@ant-design/icons';

/* 导航与页面 */
export const PAGE_ICONS = {
  dashboard: DashboardOutlined,
  marketing: RiseOutlined,
  risk: AlertOutlined,
  orders: ProfileOutlined,
  inbox: InboxOutlined,
  customers: ApartmentOutlined,
  canvas: PartitionOutlined,
  skills: ExperimentOutlined,
  evals: BarChartOutlined,
  models: FundProjectionScreenOutlined,
  guardrails: SafetyCertificateOutlined,
  scenes: AppstoreOutlined,
  scheduler: FieldTimeOutlined,
  runs: HistoryOutlined,
  audit: FileProtectOutlined,
  settings: SettingOutlined,
  mobile: MobileOutlined,
  journey: NodeIndexOutlined,
  trace: NodeIndexOutlined,
};

/* 六个智能体 */
export const AGENT_ICONS = {
  filter: FilterOutlined,
  collect: DatabaseOutlined,
  analyze: BulbOutlined,
  advise: AimOutlined,
  review: AuditOutlined,
  dispatch: SendOutlined,
};

/* 四个触达渠道 */
export const CHANNEL_ICONS = {
  todo: PushpinOutlined,
  mail: MailOutlined,
  imsg: NotificationOutlined,
  workorder: FileTextOutlined,
};

/* 六个角色 */
/* 按岗位而非人员取图标：人员会增减，岗位是稳定的分类 */
export const ROLE_ICONS = {
  sysAdmin: ToolOutlined,
  deptAdminMk: BuildOutlined,
  deptAdminRk: SafetyOutlined,
  branchDeptMk: ApartmentOutlined,
  branchDeptRk: AuditOutlined,
  subPresident: BankOutlined,
  rmCorp: UserOutlined,
  rmRetail: TeamOutlined,
};

/* 动作与状态 */
export const ACTION_ICONS = {
  run: PlayCircleOutlined,
  replay: ReloadOutlined,
  reset: DeleteOutlined,
  useful: LikeOutlined,
  useless: DislikeOutlined,
  evidence: LinkOutlined,
  pause: PauseCircleOutlined,
  event: ThunderboltOutlined,
  scan: SearchOutlined,
  brake: StopOutlined,
  fastforward: ForwardOutlined,
  ok: CheckCircleOutlined,
  warn: WarningOutlined,
  error: ExclamationCircleOutlined,
  demo: VideoCameraOutlined,
  appearance: BgColorsOutlined,
  ports: ApiOutlined,
  perm: LockOutlined,
  about: InfoCircleOutlined,
  export: ExportOutlined,
  add: PlusOutlined,
  team: TeamOutlined,
};

/** 按登记表取图标：<Icon set={PAGE_ICONS} name="dashboard" /> */
export function Icon({ set, name, ...rest }) {
  const C = (set || PAGE_ICONS)[name];
  return C ? <C {...rest} /> : null;
}

export const PageIcon = ({ name, ...rest }) => <Icon set={PAGE_ICONS} name={name} {...rest} />;
export const AgentIcon = ({ name, ...rest }) => <Icon set={AGENT_ICONS} name={name} {...rest} />;
export const ChannelIcon = ({ name, ...rest }) => <Icon set={CHANNEL_ICONS} name={name} {...rest} />;
export const RoleIcon = ({ name, ...rest }) => <Icon set={ROLE_ICONS} name={name} {...rest} />;
export const ActionIcon = ({ name, ...rest }) => <Icon set={ACTION_ICONS} name={name} {...rest} />;

/** 引擎标识色：营销＝槽位 1（蓝），风控＝槽位 2（橙）——与图表同一套色 */
export const ENGINE_ICON = { mk: RiseOutlined, rk: AlertOutlined };
