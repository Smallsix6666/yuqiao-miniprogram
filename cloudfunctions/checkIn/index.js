const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const RECORD_COLLECTION = 'checkin_records';
const USER_COLLECTION = 'users';

function chinaDate(offsetDays = 0) {
  const value = new Date(Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 86400000);
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
}

function uniqueDates(values) {
  return Array.from(new Set((values || []).filter(value => /^\d{4}-\d{2}-\d{2}$/.test(String(value)))))
    .sort()
    .reverse()
    .slice(0, 60);
}

async function getUser(openid) {
  const result = await db.collection(USER_COLLECTION).where({ _openid: openid }).limit(1).get();
  return result.data[0] || null;
}

async function getLegacyRecords(openid, limit = 60) {
  try {
    const result = await db.collection(RECORD_COLLECTION)
      .where({ _openid: openid })
      .orderBy('date', 'desc')
      .limit(limit)
      .get();
    return result.data || [];
  } catch (error) {
    console.warn('[checkIn] 历史打卡集合不可用，改用用户汇总字段', error.message);
    return [];
  }
}

async function buildState(user, openid) {
  const stored = user.checkIn || {};
  if (stored.lastDate || stored.totalDays || (stored.recentDates || []).length) {
    return {
      lastDate: stored.lastDate || '',
      consecutiveDays: Number(stored.consecutiveDays || 0),
      totalDays: Number(stored.totalDays || 0),
      recentDates: uniqueDates(stored.recentDates || [])
    };
  }

  const records = await getLegacyRecords(openid);
  const recentDates = uniqueDates(records.map(item => item.date));
  return {
    lastDate: recentDates[0] || '',
    consecutiveDays: Number((records[0] && records[0].consecutiveDays) || 0),
    totalDays: recentDates.length,
    recentDates
  };
}

function presentState(state) {
  const today = chinaDate();
  const yesterday = chinaDate(-1);
  const hasCheckedIn = state.lastDate === today;
  const consecutiveDays = (state.lastDate === today || state.lastDate === yesterday)
    ? Number(state.consecutiveDays || 0)
    : 0;
  return {
    hasCheckedIn,
    consecutiveDays,
    totalDays: Number(state.totalDays || 0),
    recentDates: uniqueDates(state.recentDates),
    lastDate: state.lastDate || ''
  };
}

async function saveRecordBestEffort(openid, summary) {
  try {
    const recordId = `${openid}_${summary.lastDate.replace(/-/g, '')}`;
    await db.collection(RECORD_COLLECTION).doc(recordId).set({
      data: {
        _openid: openid,
        date: summary.lastDate,
        timestamp: Date.now(),
        consecutiveDays: summary.consecutiveDays,
        totalDays: summary.totalDays,
        createTime: db.serverDate()
      }
    });
  } catch (error) {
    // 历史集合是辅助记录；不存在或权限异常时不应阻断核心打卡。
    console.warn('[checkIn] 历史记录保存失败，用户汇总已保存', error.message);
  }
}

exports.main = async event => {
  const openid = cloud.getWXContext().OPENID;
  const action = event.action || 'getCheckInStatus';

  try {
    if (!openid) return { success: false, message: '登录状态无效，请重新登录' };
    const user = await getUser(openid);
    if (!user) return { success: false, message: '请先登录后再打卡' };

    const state = await buildState(user, openid);

    if (action === 'getCheckInStatus' || action === 'getConsecutiveDays') {
      const data = presentState(state);
      return Object.assign({ success: true, data }, data);
    }

    if (action === 'getCheckInHistory') {
      const records = await getLegacyRecords(openid, Math.min(60, Math.max(1, Number(event.limit || 30))));
      return { success: true, data: records, summary: presentState(state) };
    }

    if (action !== 'checkIn') return { success: false, message: '未知操作' };

    const today = chinaDate();
    const yesterday = chinaDate(-1);
    if (state.lastDate === today) {
      const data = presentState(state);
      return Object.assign({ success: true, alreadyChecked: true, message: '今日已完成打卡', data }, data);
    }

    const consecutiveDays = state.lastDate === yesterday ? Number(state.consecutiveDays || 0) + 1 : 1;
    const summary = {
      lastDate: today,
      consecutiveDays,
      totalDays: Number(state.totalDays || 0) + 1,
      recentDates: uniqueDates([today].concat(state.recentDates || [])),
      lastCheckInAt: db.serverDate()
    };

    await db.collection(USER_COLLECTION).doc(user._id).update({
      data: { checkIn: summary, updatedAt: db.serverDate() }
    });
    await saveRecordBestEffort(openid, summary);

    const data = presentState(summary);
    return Object.assign({ success: true, alreadyChecked: false, message: '打卡成功', data }, data);
  } catch (error) {
    console.error('[checkIn]', error);
    const message = /permission/i.test(error.message || '')
      ? '打卡数据权限异常，请重新登录后再试'
      : (error.message || '打卡服务暂时不可用');
    return { success: false, message };
  }
};
