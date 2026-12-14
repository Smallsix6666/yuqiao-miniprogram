const cloud = require('wx-server-sdk');
const bcrypt = require('bcryptjs');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const STAGE_RULES = {
  '初级训练': { vocabulary: ['初级'], sentence: ['简单'] },
  '中级训练': { vocabulary: ['中级'], sentence: ['较简单', '中等'] },
  '高级训练': { vocabulary: ['高级'], sentence: ['较难', '困难'] }
};

function sanitize(user) {
  if (!user) return null;
  const safe = Object.assign({}, user);
  delete safe.password;
  delete safe.passwordHash;
  return safe;
}

async function getUser(openid) {
  const result = await db.collection('users').where({ _openid: openid }).limit(1).get();
  return result.data[0] || null;
}

async function safeQuery(promise, fallback) {
  try { return await promise; }
  catch (error) { return fallback; }
}

function chinaDate(offsetDays = 0) {
  const value = new Date(Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 86400000);
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
}

async function getAllQuestionMeta(collectionName) {
  const collection = db.collection(collectionName);
  const countResult = await safeQuery(collection.count(), { total: 0 });
  const total = Number(countResult.total || 0);
  const batchSize = 100;
  const tasks = [];
  for (let offset = 0; offset < total; offset += batchSize) {
    tasks.push(collection.field({ _id: true, level: true }).skip(offset).limit(batchSize).get());
  }
  if (!tasks.length) return [];
  const results = await Promise.all(tasks.map(task => safeQuery(task, { data: [] })));
  return results.reduce((items, result) => items.concat(result.data || []), []);
}

function progressItem(completedIds, items) {
  const ids = Array.from(new Set((items || []).map(item => String(item._id || '')).filter(Boolean)));
  const completed = ids.filter(id => completedIds.has(id)).length;
  const total = ids.length;
  return {
    completed,
    total,
    percentage: total ? Math.min(100, Math.round(completed / total * 100)) : 0
  };
}

async function getTrainingProgress(progressRecord) {
  const completedIds = new Set((progressRecord.completedQuestionIds || []).map(id => String(id)));
  const [vocabulary, sentences] = await Promise.all([
    getAllQuestionMeta('vocabulary'),
    getAllQuestionMeta('sentence')
  ]);
  const stages = {};

  Object.keys(STAGE_RULES).forEach(stageName => {
    const rule = STAGE_RULES[stageName];
    const stageItems = vocabulary
      .filter(item => rule.vocabulary.includes(item.level))
      .concat(sentences.filter(item => rule.sentence.includes(item.level)));
    stages[stageName] = progressItem(completedIds, stageItems);
  });

  return {
    overall: progressItem(completedIds, vocabulary.concat(sentences)),
    stages
  };
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  try {
    const user = await getUser(openid);
    if (!user) return { success: false, message: '用户不存在或登录已过期' };

    if (event.action === 'update') {
      const nickName = String(event.nickName || '').trim().slice(0, 20);
      const slogan = String(event.slogan || '').trim().slice(0, 40);
      const rehabilitationGoal = String(event.rehabilitationGoal || '').trim().slice(0, 100);
      const avatarUrl = String(event.avatarUrl || '').trim();
      if (!nickName) return { success: false, message: '昵称不能为空' };
      await db.collection('users').doc(user._id).update({
        data: {
          nickName,
          avatarUrl,
          profile: Object.assign({}, user.profile || {}, { slogan, rehabilitationGoal }),
          updatedAt: db.serverDate()
        }
      });
      const updated = await getUser(openid);
      return { success: true, user: sanitize(updated) };
    }

    if (event.action === 'changePassword') {
      if (!user.passwordHash) return { success: false, message: '微信账号无需设置密码' };
      const oldPassword = String(event.oldPassword || '');
      const newPassword = String(event.newPassword || '');
      if (!(await bcrypt.compare(oldPassword, user.passwordHash))) {
        return { success: false, message: '原密码不正确' };
      }
      if (!/^(?=.*[a-zA-Z])(?=.*\d).{8,32}$/.test(newPassword)) {
        return { success: false, message: '新密码需为 8-32 位，并包含字母和数字' };
      }
      await db.collection('users').doc(user._id).update({
        data: { passwordHash: await bcrypt.hash(newPassword, 10), updatedAt: db.serverDate() }
      });
      return { success: true, message: '密码已更新' };
    }

    const [progressRes, checkInRes, evaluationRes] = await Promise.all([
      safeQuery(db.collection('user_progress').where({ _openid: openid }).limit(1).get(), { data: [] }),
      user.checkIn
        ? Promise.resolve({ data: [] })
        : safeQuery(db.collection('checkin_records').where({ _openid: openid }).orderBy('date', 'desc').limit(1).get(), { data: [] }),
      safeQuery(db.collection('evaluations').where({ _openid: openid }).orderBy('createTime', 'desc').limit(20).get(), { data: [] })
    ]);

    const progress = progressRes.data[0] || {};
    const trainingProgress = await getTrainingProgress(progress);
    const lastCheckIn = checkInRes.data[0] || {};
    const checkInState = user.checkIn || lastCheckIn;
    const activeConsecutiveDays = [chinaDate(), chinaDate(-1)].includes(checkInState.lastDate || checkInState.date)
      ? Number(checkInState.consecutiveDays || 0)
      : 0;
    const evaluations = evaluationRes.data || [];
    const scores = evaluations.map(item => Number(item.totalScore || item.averageScore || item.score || 0)).filter(Boolean);
    const averageScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    const latestRaw = evaluations[0] || null;
    const dimensions = latestRaw && (latestRaw.dimensionScores || latestRaw.scores) || {};
    const latest = latestRaw ? {
      averageScore: Number(latestRaw.averageScore || latestRaw.totalScore || latestRaw.score || 0),
      completedCount: Number(latestRaw.completedCount || 1),
      totalItems: Number(latestRaw.totalItems || 1),
      createdAt: latestRaw.createTime || latestRaw.createdAt,
      scores: {
        fluency: Number(dimensions.fluency || latestRaw.score || 0),
        accuracy: Number(dimensions.accuracy || latestRaw.score || 0),
        comprehension: Number(dimensions.comprehension || latestRaw.score || 0),
        vocabulary: Number(dimensions.vocabulary || latestRaw.score || 0),
        sentenceComplexity: Number(dimensions.complexity || dimensions.sentenceComplexity || latestRaw.score || 0)
      }
    } : null;

    return {
      success: true,
      user: sanitize(user),
      stats: {
        completed: trainingProgress.overall.completed,
        total: trainingProgress.overall.total,
        progress: trainingProgress.overall.percentage,
        consecutiveDays: activeConsecutiveDays,
        totalCheckInDays: Number(checkInState.totalDays || 0),
        evaluationCount: evaluations.length,
        averageScore
      },
      trainingProgress,
      latestEvaluation: latest
    };
  } catch (error) {
    console.error('[userProfile]', error);
    return { success: false, message: '个人资料服务暂时不可用' };
  }
};
