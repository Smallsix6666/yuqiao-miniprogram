// 云函数：接收和处理手环数据
const cloud = require('wx-server-sdk')
cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()
const _ = db.command

// 手环数据处理器
class WristbandDataProcessor {
  constructor() {
    // 手环数据类型定义
    this.dataTypes = {
      HEART_RATE: 'heart_rate',
      EDA: 'skin_conductance',
      MOVEMENT: 'movement',
      BATTERY: 'battery',
      CONNECTION: 'connection_status'
    }

    // 数据阈值配置
    this.thresholds = {
      heartRate: {
        min: 40,
        max: 160,
        normalRange: [60, 100],
        alertHigh: 120,
        alertLow: 50
      },
      skinConductance: {
        baseline: 5,
        alertHigh: 15
      },
      movement: {
        inactivityThreshold: 0.1, // 10秒内无明显运动
        highActivityThreshold: 0.8
      },
      battery: {
        lowLevel: 20,
        criticalLevel: 10
      }
    }

    // 实时反馈规则
    this.feedbackRules = {
      // 心率反馈
      heartRateTooHigh: {
        condition: (hr) => hr > this.thresholds.heartRate.alertHigh,
        message: '心率过高，请放松并深呼吸',
        severity: 'warning'
      },
      heartRateTooLow: {
        condition: (hr) => hr < this.thresholds.heartRate.alertLow,
        message: '心率偏低，建议适当活动',
        severity: 'info'
      },

      // 紧张度反馈
      highTension: {
        condition: (eda) => eda > this.thresholds.skinConductance.alertHigh,
        message: '检测到紧张情绪，建议深呼吸放松',
        severity: 'warning'
      },

      // 活动度反馈
      lowActivity: {
        condition: (movement) => movement < this.thresholds.movement.inactivityThreshold,
        message: '练习时请保持适当的手部动作',
        severity: 'info'
      },
      highActivity: {
        condition: (movement) => movement > this.thresholds.movement.highActivityThreshold,
        message: '动作幅度过大，请保持适中的手势',
        severity: 'info'
      }
    }
  }

  // 处理手环数据
  async processData(data) {
    const { openid, deviceId, dataType, value, timestamp } = data

    // 1. 验证数据
    if (!this.validateData(data)) {
      return { success: false, error: '数据验证失败' }
    }

    // 2. 根据数据类型处理
    switch (dataType) {
      case this.dataTypes.HEART_RATE:
        return this.processHeartRateData(openid, deviceId, value, timestamp)

      case this.dataTypes.EDA:
        return this.processEDAData(openid, deviceId, value, timestamp)

      case this.dataTypes.MOVEMENT:
        return this.processMovementData(openid, deviceId, value, timestamp)

      case this.dataTypes.BATTERY:
        return this.processBatteryData(openid, deviceId, value, timestamp)

      case this.dataTypes.CONNECTION:
        return this.processConnectionData(openid, deviceId, value, timestamp)

      default:
        return { success: false, error: '未知数据类型' }
    }
  }

  // 验证数据
  validateData(data) {
    const { openid, deviceId, dataType, value, timestamp } = data

    if (!openid || !deviceId || !dataType || value === undefined || !timestamp) {
      console.error('数据验证失败：缺少必要字段')
      return false
    }

    // 检查时间戳是否合理（不能是未来时间）
    if (timestamp > Date.now() + 60000) {
      console.error('数据验证失败：时间戳无效')
      return false
    }

    // 检查数值范围
    if (dataType === this.dataTypes.HEART_RATE) {
      if (value < this.thresholds.heartRate.min || value > this.thresholds.heartRate.max) {
        console.error('数据验证失败：心率值超出范围')
        return false
      }
    }

    return true
  }

  // 处理心率数据
  async processHeartRateData(openid, deviceId, value, timestamp) {
    try {
      // 1. 存储原始数据
      await db.collection('wristband_heart_rate').add({
        data: {
          openid,
          deviceId,
          value,
          timestamp,
          createTime: db.serverDate()
        }
      })

      // 2. 计算基准心率（最近10次的平均值）
      const recentData = await db.collection('wristband_heart_rate')
        .where({
          openid,
          deviceId,
          timestamp: _.gt(timestamp - 300000) // 最近5分钟
        })
        .orderBy('timestamp', 'desc')
        .limit(10)
        .get()

      const baseline = recentData.data.length > 0
        ? Math.round(recentData.data.reduce((sum, d) => sum + d.value, 0) / recentData.data.length)
        : value

      // 3. 生成实时反馈
      const feedback = this.generateHeartRateFeedback(value, baseline)

      // 4. 更新用户实时状态
      await this.updateUserRealtimeStatus(openid, {
        heartRate: {
          current: value,
          baseline,
          timestamp
        }
      })

      return {
        success: true,
        data: {
          type: 'heart_rate',
          value,
          baseline,
          feedback
        }
      }
    } catch (error) {
      console.error('处理心率数据失败：', error)
      return { success: false, error: error.message }
    }
  }

  // 处理皮肤电导数据（紧张度）
  async processEDAData(openid, deviceId, value, timestamp) {
    try {
      // 1. 存储原始数据
      await db.collection('wristband_skin_conductance').add({
        data: {
          openid,
          deviceId,
          value,
          timestamp,
          createTime: db.serverDate()
        }
      })

      // 2. 计算基准值
      const recentData = await db.collection('wristband_skin_conductance')
        .where({
          openid,
          deviceId,
          timestamp: _.gt(timestamp - 300000)
        })
        .orderBy('timestamp', 'desc')
        .limit(10)
        .get()

      const baseline = recentData.data.length > 0
        ? (recentData.data.reduce((sum, d) => sum + d.value, 0) / recentData.data.length).toFixed(2)
        : value.toFixed(2)

      // 3. 计算紧张程度
      const stressLevel = Math.min(100, Math.round((value / this.thresholds.skinConductance.alertHigh) * 100))
      const tensionLevel = stressLevel < 30 ? '放松' : stressLevel < 60 ? '适中' : '紧张'

      // 4. 生成反馈
      const feedback = this.generateTensionFeedback(value, baseline, tensionLevel)

      return {
        success: true,
        data: {
          type: 'skin_conductance',
          value,
          baseline,
          stressLevel,
          tensionLevel,
          feedback
        }
      }
    } catch (error) {
      console.error('处理皮肤电导数据失败：', error)
      return { success: false, error: error.message }
    }
  }

  // 处理运动数据
  async processMovementData(openid, deviceId, value, timestamp) {
    try {
      // 1. 存储原始数据
      await db.collection('wristband_movement').add({
        data: {
          openid,
          deviceId,
          value,
          timestamp,
          createTime: db.serverDate()
        }
      })

      // 2. 计算最近1分钟的平均活动度
      const recentData = await db.collection('wristband_movement')
        .where({
          openid,
          deviceId,
          timestamp: _.gt(timestamp - 60000)
        })
        .orderBy('timestamp', 'desc')
        .limit(60) // 假设每秒一次数据
        .get()

      const averageActivity = recentData.data.length > 0
        ? (recentData.data.reduce((sum, d) => sum + d.value, 0) / recentData.data.length).toFixed(2)
        : value.toFixed(2)

      // 3. 生成反馈
      const feedback = this.generateMovementFeedback(value, averageActivity)

      return {
        success: true,
        data: {
          type: 'movement',
          value,
          averageActivity,
          feedback
        }
      }
    } catch (error) {
      console.error('处理运动数据失败：', error)
      return { success: false, error: error.message }
    }
  }

  // 处理电池数据
  async processBatteryData(openid, deviceId, value, timestamp) {
    try {
      // 1. 存储数据
      await db.collection('wristband_battery').add({
        data: {
          openid,
          deviceId,
          value,
          timestamp,
          createTime: db.serverDate()
        }
      })

      // 2. 生成电池预警
      let feedback = null
      if (value <= this.thresholds.battery.criticalLevel) {
        feedback = {
          message: '手环电量严重不足，请立即充电',
          severity: 'critical'
        }
      } else if (value <= this.thresholds.battery.lowLevel) {
        feedback = {
          message: '手环电量偏低，建议及时充电',
          severity: 'warning'
        }
      }

      return {
        success: true,
        data: {
          type: 'battery',
          value,
          feedback
        }
      }
    } catch (error) {
      console.error('处理电池数据失败：', error)
      return { success: false, error: error.message }
    }
  }

  // 处理连接状态
  async processConnectionData(openid, deviceId, value, timestamp) {
    try {
      await db.collection('wristband_connection').add({
        data: {
          openid,
          deviceId,
          status: value, // 'connected' | 'disconnected'
          timestamp,
          createTime: db.serverDate()
        }
      })

      return {
        success: true,
        data: {
          type: 'connection',
          status: value
        }
      }
    } catch (error) {
      console.error('处理连接数据失败：', error)
      return { success: false, error: error.message }
    }
  }

  // 生成心率反馈
  generateHeartRateFeedback(current, baseline) {
    const variance = Math.abs(current - baseline)
    const percentage = baseline > 0 ? (variance / baseline * 100).toFixed(1) : 0

    // 心率异常检测
    if (this.feedbackRules.heartRateTooHigh.condition(current)) {
      return {
        message: this.feedbackRules.heartRateTooHigh.message,
        severity: this.feedbackRules.heartRateTooHigh.severity,
        variance,
        percentage
      }
    }

    if (this.feedbackRules.heartRateTooLow.condition(current)) {
      return {
        message: this.feedbackRules.heartRateTooLow.message,
        severity: this.feedbackRules.heartRateTooLow.severity,
        variance,
        percentage
      }
    }

    // 心率平稳反馈
    if (variance < 10) {
      return {
        message: '心率平稳，状态良好',
        severity: 'success',
        variance,
        percentage
      }
    }

    return {
      message: '心率正常波动',
      severity: 'info',
      variance,
      percentage
    }
  }

  // 生成紧张度反馈
  generateTensionFeedback(current, baseline, tensionLevel) {
    if (this.feedbackRules.highTension.condition(current)) {
      return {
        message: this.feedbackRules.highTension.message,
        severity: this.feedbackRules.highTension.severity,
        tensionLevel
      }
    }

    if (tensionLevel === '放松') {
      return {
        message: '身心放松，练习状态良好',
        severity: 'success',
        tensionLevel
      }
    }

    return {
      message: '状态适中',
      severity: 'info',
      tensionLevel
    }
  }

  // 生成运动反馈
  generateMovementFeedback(current, average) {
    if (this.feedbackRules.lowActivity.condition(average)) {
      return {
        message: this.feedbackRules.lowActivity.message,
        severity: this.feedbackRules.lowActivity.severity
      }
    }

    if (this.feedbackRules.highActivity.condition(average)) {
      return {
        message: this.feedbackRules.highActivity.message,
        severity: this.feedbackRules.highActivity.severity
      }
    }

    return {
      message: '动作适度',
      severity: 'success'
    }
  }

  // 更新用户实时状态
  async updateUserRealtimeStatus(openid, statusData) {
    try {
      await db.collection('user_realtime_status').doc(openid).set({
        data: {
          ...statusData,
          lastUpdateTime: db.serverDate()
        }
      })
    } catch (error) {
      console.error('更新实时状态失败：', error)
    }
  }

  // 获取用户实时状态（用于前端查询）
  async getUserRealtimeStatus(openid) {
    try {
      const res = await db.collection('user_realtime_status').doc(openid).get()
      return res.data || null
    } catch (error) {
      console.error('获取实时状态失败：', error)
      return null
    }
  }
}

// 云函数主入口
exports.main = async (event) => {
  const processor = new WristbandDataProcessor()

  try {
    // event.action 决定执行的操作
    switch (event.action) {
      case 'processData':
        return await processor.processData(event.data)

      case 'getRealtimeStatus':
        return {
          success: true,
          data: await processor.getUserRealtimeStatus(event.openid)
        }

      default:
        return {
          success: false,
          error: '未知操作类型'
        }
    }
  } catch (error) {
    console.error('手环数据处理失败：', error)
    return {
      success: false,
      error: error.message
    }
  }
}
