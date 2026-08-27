/* 工小策 · 组织架构、岗位与人员
 *
 * 一级分行（省行）→ 二级分行 → 支行 → 客户经理。
 *
 * 三张表分开：
 *   ORGS       机构树，客户与人员都挂在机构上
 *   POSITIONS  岗位，定义条线与数据范围，不含具体人
 *   USERS      人员，= 岗位 × 机构，也是系统里可切换的身份
 *
 * 数据范围由「机构子树 ∩ 条线」两个维度交出来，不再是写死的姓名映射。
 */

export const ORGS = [
  { id: 'HQ', name: '省分行', short: '省行', level: 1, parent: null },
  { id: 'BR-C', name: '城区二级分行', short: '城区分行', level: 2, parent: 'HQ' },
  { id: 'BR-H', name: '高新二级分行', short: '高新分行', level: 2, parent: 'HQ' },
  { id: 'SB-CD', name: '城东支行', short: '城东', level: 3, parent: 'BR-C' },
  { id: 'SB-GX', name: '高新支行', short: '高新', level: 3, parent: 'BR-H' },
];

export const ORG_LEVEL_NAME = { 1: '一级分行', 2: '二级分行', 3: '支行' };

const ORG_MAP = Object.fromEntries(ORGS.map((o) => [o.id, o]));
export const org = (id) => ORG_MAP[id] || null;
export const orgName = (id) => (ORG_MAP[id] ? ORG_MAP[id].name : '—');

/** 从某机构往上到根的路径（含自身） */
export function orgPath(id) {
  const path = [];
  let cur = ORG_MAP[id];
  while (cur) { path.push(cur); cur = cur.parent ? ORG_MAP[cur.parent] : null; }
  return path;
}

/** target 是否落在 root 的机构子树内 */
export function inOrgSubtree(root, target) {
  if (!root || !target) return false;
  return orgPath(target).some((o) => o.id === root);
}

export const childOrgs = (id) => ORGS.filter((o) => o.parent === id);

/* ============================================================
 * 岗位：条线 + 数据范围
 *   line  mk 营销 / rk 风控 / all 双线
 *   scope self 仅本人名下 / subtree 本机构及以下 / platform 全平台
 * ============================================================ */
export const POSITIONS = {
  sysAdmin: {
    id: 'sysAdmin', name: '系统管理员', dept: '科技部', line: 'all', scope: 'platform',
    duty: '通道配置、模型接入、运行台账、故障定位。拥有全部页面。',
  },
  deptAdminMk: {
    id: 'deptAdminMk', name: '公司业务部管理员', dept: '省行公司业务部', line: 'mk', scope: 'subtree',
    duty: '营销条线场景编排、Skill 迭代、评测回归，并承担本条线合规审查。',
  },
  deptAdminRk: {
    id: 'deptAdminRk', name: '信贷管理部管理员', dept: '省行信贷管理部', line: 'rk', scope: 'subtree',
    duty: '风控条线场景编排、Skill 迭代、评测回归，并承担本条线合规审查。越权升级终点。',
  },
  branchDeptMk: {
    id: 'branchDeptMk', name: '公司业务部经理', dept: '二级分行公司业务部', line: 'mk', scope: 'subtree',
    duty: '统筹辖内商机工单，按 SLA 督办，分配未认领线索。不建场景——场景建设是省行职能。',
  },
  branchDeptRk: {
    id: 'branchDeptRk', name: '信贷管理部经理', dept: '二级分行信贷管理部', line: 'rk', scope: 'subtree',
    duty: '统筹辖内风险工单，按 SLA 督办，排查担保圈传导。不建场景——场景建设是省行职能。',
  },
  subPresident: {
    id: 'subPresident', name: '支行行长', dept: '支行', line: 'all', scope: 'subtree',
    duty: '看本支行双线态势，对超时工单督办、对高风险拍板。',
  },
  rmCorp: {
    id: 'rmCorp', name: '对公客户经理', dept: '支行公司业务团队', line: 'all', scope: 'self',
    duty: '处置名下对公客户的商机与风险工单，回填结论。',
  },
  rmRetail: {
    id: 'rmRetail', name: '个人客户经理', dept: '支行零售团队', line: 'all', scope: 'self',
    duty: '处置名下个人与小微客户的商机与风险工单，回填结论。',
  },
};

export const SCOPE_LABEL = {
  self: '仅本人名下',
  subtree: '本机构及下辖',
  platform: '全平台',
};

export const LINE_LABEL = { mk: '营销条线', rk: '风控条线', all: '双线' };

/* ============================================================
 * 人员 = 岗位 × 机构，同时是系统里可切换的身份
 * ============================================================ */
export const USERS = [
  { id: 'zhao', name: '赵刚', position: 'sysAdmin', org: 'HQ', surface: 'desktop', home: '/dashboard' },
  { id: 'chen', name: '陈蕾', position: 'deptAdminMk', org: 'HQ', surface: 'desktop', home: '/scenes' },
  { id: 'zhou', name: '周敏', position: 'deptAdminRk', org: 'HQ', surface: 'desktop', home: '/scenes' },
  { id: 'wu', name: '吴颖', position: 'branchDeptMk', org: 'BR-C', surface: 'desktop', home: '/marketing' },
  { id: 'li', name: '李静', position: 'branchDeptRk', org: 'BR-C', surface: 'desktop', home: '/risk' },
  { id: 'wang', name: '王涛', position: 'subPresident', org: 'SB-CD', surface: 'desktop', home: '/dashboard' },
  { id: 'zhang', name: '张明', position: 'rmCorp', org: 'SB-CD', surface: 'mobile', home: '/inbox' },
  { id: 'liu', name: '刘伟', position: 'rmCorp', org: 'SB-GX', surface: 'mobile', home: '/inbox' },
  { id: 'sun', name: '孙丽', position: 'rmRetail', org: 'SB-CD', surface: 'mobile', home: '/inbox' },
];

const USER_MAP = Object.fromEntries(USERS.map((u) => [u.id, u]));
export const user = (id) => USER_MAP[id] || null;

/** 人员的完整档案：岗位属性摊平上来，页面直接读 */
export function profile(id) {
  const u = USER_MAP[id];
  if (!u) return null;
  const p = POSITIONS[u.position];
  const o = ORG_MAP[u.org];
  return {
    ...p,
    ...u,
    // 展开顺序：岗位在前、人员在后，避免岗位的 id/name 覆盖人员的
    id: u.id,
    userId: u.id,
    name: u.name,
    position: u.position,
    positionName: p.name,
    orgId: u.org,
    orgName: o ? o.name : '—',
    orgLevel: o ? o.level : null,
    title: `${p.name} · ${o ? o.name : p.dept}`,
  };
}

export const usersByOrg = (orgId) => USERS.filter((u) => u.org === orgId);

/* 湖表里存的是机构名与客户经理姓名（文本），不是 id——
   老库没有 org_id / manager_id 列，靠名字回落解析，避免为了两列去改表结构。 */
const ORG_BY_NAME = Object.fromEntries(ORGS.flatMap((o) => [[o.name, o.id], [o.short, o.id]]));
export const orgIdByName = (name) => ORG_BY_NAME[String(name || '').replace(/（.*）$/, '')] || null;

const USER_BY_NAME = Object.fromEntries(USERS.map((u) => [u.name, u.id]));
export const userIdByName = (name) => USER_BY_NAME[name] || null;

/* ============================================================
 * 数据范围：一条记录该不该被这个人看到
 * ============================================================ */

/** 工单/客户是否在此人的可见范围内。record 需带 orgId 与（工单）engine */
export function canSee(userId, record) {
  const me = profile(userId);
  if (!me || !record) return false;
  if (me.scope === 'platform') return true;

  // 派给我的、或我名下的，一律可见——未开户客户没有属地机构，
  // 若只按机构子树判定，上收到省行部门的工单反而对收单人不可见。
  if (record.assignee === userId || record.managerId === userId) return true;

  // 我归口的场景产出的工单，跨条线也可见：
  // 部门可以在两条线下建场景，建了却看不到产出就等于没归口。
  if (record.ownerPosition && record.ownerPosition === me.position) return true;

  // 条线：岗位限定了条线的，只看本条线
  const line = record.engine || record.line;
  if (me.line !== 'all' && line && line !== me.line) return false;

  if (me.scope === 'self') return false;
  // subtree：本机构及以下
  return inOrgSubtree(me.orgId, record.orgId);
}

/** 过滤一批记录 */
export const visible = (userId, list) => (list || []).filter((r) => canSee(userId, r));

/* ============================================================
 * 场景归属：每类场景归口一个省行业务部门
 *
 * 归口与条线是两件事，不绑定：
 *   engine  场景落在哪个工作台、分析长什么样
 *   owner   哪个部门负责建设与维护
 * 例如 MK-09「贷款到期续作商机」与 RK-09「普惠贷款到期提醒」触发信号几乎相同，
 * 一个当商机、一个当提醒，归口哪个部门是业务决策而非条线的机械结果。
 * 因此任一业务部门都可以在两条线下建场景，建出来的归自己管。
 * ============================================================ */
export const LINE_DEPT = { mk: 'deptAdminMk', rk: 'deptAdminRk' };

/** 省行业务部门岗位——有场景建设权的那一类 */
export const DEPT_POSITIONS = Object.values(LINE_DEPT);

/** 场景的归口岗位。显式 owner 优先，否则按条线推定 */
export const sceneOwner = (scene) => (scene && scene.owner) || LINE_DEPT[scene?.engine] || null;

/** 归口部门那个岗位上的**人**。
    sceneOwner() 返回的是岗位 id（deptAdminMk），而工单的 assignee 是用户 id
    （chen）——两者混用会让工单上显示成 deptAdminMk 这样的原始串。
    需要派单给归口部门时用这个。 */
export const sceneOwnerUser = (scene) => {
  const pos = sceneOwner(scene);
  if (!pos) return null;
  const u = USERS.find((x) => x.position === pos);
  return u ? u.id : null;
};

/** 归口部门的显示名 */
export const sceneOwnerName = (scene) => {
  const p = POSITIONS[sceneOwner(scene)];
  return p ? p.dept : '—';
};

/** 场景对所有能进场景中心的角色可见——跨部门透明，但只有归口部门能改 */
export const canViewScene = () => true;

/** 这个场景是否归当前身份所在部门管辖 */
export function ownsScene(userId, scene) {
  const me = profile(userId);
  return Boolean(me) && me.position === sceneOwner(scene);
}

/** 此人能否修改这个场景（编排 / Skill / 调度 / 新增） */
export function canEditScene(userId, scene) {
  const me = profile(userId);
  if (!me) return false;
  if (me.scope === 'platform') return true;          // 系统管理员
  return me.position === sceneOwner(scene);          // 归口部门管理员
}

/** 此人能否新增场景。业务部门管理员与系统管理员可以，其余不行 */
export function canCreateScene(userId) {
  const me = profile(userId);
  if (!me) return false;
  return me.scope === 'platform' || DEPT_POSITIONS.includes(me.position);
}

/** 新增场景时可选的条线——两条线都开放，默认落在本部门主管条线 */
export function creatableLines(userId) {
  return canCreateScene(userId) ? ['mk', 'rk'] : [];
}

/** 本部门主管条线，用作新增时的默认值 */
export function primaryLine(userId) {
  const me = profile(userId);
  if (!me) return 'mk';
  const own = Object.entries(LINE_DEPT).find(([, pos]) => pos === me.position);
  return own ? own[0] : (me.line === 'rk' ? 'rk' : 'mk');
}

/** 新建场景的归口部门：谁建的归谁管；系统管理员代建则按条线归口 */
export function ownerForNew(userId, line) {
  const me = profile(userId);
  if (me && DEPT_POSITIONS.includes(me.position)) return me.position;
  return LINE_DEPT[line];
}

/* ============================================================
 * 属地路由：一条线索该派给谁
 *
 * 归属客户经理 → 属地支行行长 → 上级机构条线主管 → 省行条线部门管理员
 * 每一跳都有明确理由，落在工单时间线上可追溯。
 * ============================================================ */
/** 客户类型决定该由对公还是零售团队承接 */
export const rmPositionFor = (custType) => (['个人', '小微'].includes(custType) ? 'rmRetail' : 'rmCorp');

export function routeAssignee(customer, engine) {
  const line = engine === 'mk' ? 'mk' : 'rk';

  // 1. 客户有归属客户经理，直接派给他——他最了解这个客户
  if (customer && customer.managerId && USER_MAP[customer.managerId]) {
    const u = USER_MAP[customer.managerId];
    return { to: customer.managerId, reason: `按客户归属派单（${orgName(u.org)}）` };
  }

  // 2. 无归属但有属地机构：按「属地支行 × 客户类型」找承接的客户经理
  //    未开户线索走的就是这条——属地原则在这里才真正生效
  if (customer && customer.orgId) {
    const want = rmPositionFor(customer.type);
    const rm = USERS.find((u) => u.org === customer.orgId && u.position === want);
    if (rm) {
      return { to: rm.id, reason: `按属地「${orgName(customer.orgId)}」与客户类型「${customer.type}」派单` };
    }
  }

  // 3. 属地支行无对应客户经理：沿机构树向上找最近的、条线匹配的管理岗
  if (customer && customer.orgId) {
    for (const o of orgPath(customer.orgId)) {
      const head = USERS.find((u) => {
        const p = POSITIONS[u.position];
        return u.org === o.id && p.scope === 'subtree' && (p.line === 'all' || p.line === line);
      });
      if (head) {
        return { to: head.id, reason: `客户暂无归属客户经理，按属地上收至${o.name}` };
      }
    }
  }

  // 4. 连属地都没有（未开户且无拓展行）：上收到省行对应条线部门管理员
  const dept = USERS.find((u) => POSITIONS[u.position].line === line && u.org === 'HQ');
  if (dept) {
    return { to: dept.id, reason: '客户无属地机构，上收至省行条线部门认领' };
  }
  return { to: 'zhao', reason: '无法确定归属，转系统管理员' };
}

/**
 * 升级链：某人的工单超时后，依次往上升给谁。
 * 沿机构树向上找带 subtree 范围且条线匹配的岗位。
 */
export function escalationChain(userId, engine) {
  const me = profile(userId);
  if (!me) return [];
  const line = engine === 'mk' ? 'mk' : 'rk';
  const chain = [];
  // 从本人机构开始向上；本人若已是 subtree 岗位，则从上级机构起跳
  const path = orgPath(me.orgId);
  const start = me.scope === 'subtree' ? 1 : 0;
  for (let i = start; i < path.length; i++) {
    USERS.filter((u) => u.org === path[i].id).forEach((u) => {
      const p = POSITIONS[u.position];
      if (p.scope !== 'subtree' || u.id === userId) return;
      if (p.line !== 'all' && p.line !== line) return;
      if (!chain.includes(u.id)) chain.push(u.id);
    });
  }
  return chain;
}
