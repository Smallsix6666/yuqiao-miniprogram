// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()
const vocabularyCollection = db.collection('vocabulary')
const sentenceCollection = db.collection('sentence')

// 云函数入口函数
exports.main = async (event, context) => {
  const { action, type, data } = event

  try {
    const token = String(event.adminToken || '')
    const openid = cloud.getWXContext().OPENID
    const session = await db.collection('admin_sessions').where({ token, _openid: openid }).limit(1).get()
    if (!session.data.length || Number(session.data[0].expiresAt) < Date.now()) {
      return { success: false, message: '管理员登录已过期，请重新登录' }
    }
    const collection = type === 'vocabulary' ? vocabularyCollection : sentenceCollection

    switch (action) {
      case 'get_stats': {
        const [vocabularyCount, sentenceCount, progressResult] = await Promise.all([
          vocabularyCollection.count(),
          sentenceCollection.count(),
          db.collection('user_progress').orderBy('completedCount', 'desc').limit(100).get()
        ])
        return {
          success: true,
          result: {
            totalQuestions: vocabularyCount.total + sentenceCount.total,
            progressList: progressResult.data || []
          }
        }
      }

      case 'add':
        // 检查必要字段
        if (!data) {
          return {
            success: false,
            message: '请提供题目数据'
          }
        }

        // 验证必要字段
        const requiredFields = type === 'vocabulary' ? ['word', 'level', 'pronunciation'] : ['topic', 'level', 'sentence'];
        const missingFields = requiredFields.filter(field => !data[field]);
        if (missingFields.length > 0) {
          return {
            success: false,
            message: `缺少必要字段: ${missingFields.join(', ')}`
          }
        }

        // 验证level字段值
        const validLevels = type === 'vocabulary' ? ['初级', '中级', '高级'] : ['简单', '较简单', '中等', '较难', '困难'];
        if (!validLevels.includes(data.level)) {
          return {
            success: false,
            message: `无效的难度级别，可选值: ${validLevels.join(', ')}`
          }
        }

        // 生成唯一ID
        const newId = `${type}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
        const addData = {
          _id: newId,
          ...data,
          createdAt: db.serverDate(),
          updatedAt: db.serverDate()
        }

        try {
          // 添加前检查是否存在相同内容
          const existingDoc = await collection.where(
            type === 'vocabulary' ? { word: data.word } : { topic: data.topic, sentence: data.sentence }
          ).get();

          if (existingDoc.data.length > 0) {
            return {
              success: false,
              message: '已存在相同内容的题目'
            }
          }

          const addResult = await collection.add({
            data: addData
          })
          return {
            success: true,
            message: '添加成功',
            result: addResult
          }
        } catch (addErr) {
          console.error('添加题目失败:', addErr)
          return {
            success: false,
            message: '添加失败：' + (addErr.message || '未知错误'),
            error: addErr
          }
        }

      case 'delete':
        const deleteResult = await collection.doc(data._id).remove()
        return {
          success: true,
          message: '删除成功',
          result: deleteResult
        }

      case 'update':
        const { _id, ...updateData } = data;
        const updateResult = await collection.doc(_id).update({
          data: updateData
        })
        return {
          success: true,
          message: '更新成功',
          result: updateResult
        }

      case 'get_by_id':
        if (!data || !data._id) {
          return {
            success: false,
            message: '请提供题目ID'
          }
        }
        try {
          const doc = await collection.doc(data._id).get()
          if (!doc.data) {
            return {
              success: false,
              message: '未找到指定题目'
            }
          }
          return {
            success: true,
            message: '查询成功',
            result: doc.data
          }
        } catch (err) {
          return {
            success: false,
            message: '查询失败',
            error: err
          }
        }

      case 'get':
        let getQuery = {};
        if (data && data.level) {
          getQuery.level = data.level;
        }
        try {
          const { data: queryResult } = await collection.where(getQuery).get();
          return {
            success: true,
            message: '查询成功',
            result: queryResult
          }
        } catch (err) {
          return {
            success: false,
            message: '查询失败',
            error: err
          }
        }

      default:
        return {
          success: false,
          message: '无效的操作类型'
        }
    }
  } catch (err) {
    return {
      success: false,
      message: '操作失败',
      error: err
    }
  }
}
