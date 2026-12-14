const app = getApp();

Page({
  data: {
    // 蓝牙状态
    bluetoothEnabled: false,
    bluetoothAvailable: false,
    adapterAvailable: false,

    // 手环状态
    wristbandConnected: false,
    wristbandDeviceId: '',
    wristbandName: '',

    // 扫描到的设备列表
    deviceList: [],
    scanning: false,

    // 连接状态
    connecting: false,
    connectError: '',

    // 手环功能设置
    heartRateMonitoring: true,
    edaMonitoring: true,
    movementMonitoring: true,
    vibrationEnabled: true,
    notificationEnabled: true,

    // 同步设置
    autoSync: true,
    syncInterval: 5000, // 同步间隔（毫秒）

    // 手环数据
    currentHeartRate: '--',
    currentTension: '--',
    currentMovement: '--',
    batteryLevel: '--',
  },

  onLoad() {
    this.initBluetooth();
    this.loadSettings();
  },

  onUnload() {
    this.stopBluetooth();
  },

  // 初始化蓝牙
  initBluetooth() {
    // 检查蓝牙适配器是否可用
    wx.getBluetoothAdapter({
      success: (res) => {
        console.log('蓝牙适配器初始化成功:', res);
        this.setData({
          adapterAvailable: true,
          bluetoothAvailable: res.available,
          bluetoothEnabled: res.available
        });
      },
      fail: (err) => {
        console.error('蓝牙适配器初始化失败:', err);
        this.setData({
          adapterAvailable: false,
          connectError: '蓝牙适配器不可用，请检查蓝牙权限'
        });
      }
    });
  },

  // 停止蓝牙
  stopBluetooth() {
    if (this.data.scanning) {
      wx.stopBluetoothDevicesDiscovery();
    }
    // 注意：不关闭蓝牙适配器，避免影响其他页面
  },

  // 开启蓝牙
  openBluetoothAdapter() {
    wx.openBluetoothAdapter({
      success: (res) => {
        console.log('蓝牙已开启:', res);
        this.setData({
          adapterAvailable: true,
          bluetoothAvailable: true,
          bluetoothEnabled: true,
          connectError: ''
        });
        wx.showToast({
          title: '蓝牙已开启',
          icon: 'success'
        });
      },
      fail: (err) => {
        console.error('开启蓝牙失败:', err);
        this.setData({
          connectError: '开启蓝牙失败，请检查系统设置'
        });
        wx.showToast({
          title: '开启蓝牙失败',
          icon: 'none'
        });
      }
    });
  },

  // 扫描设备
  scanDevices() {
    if (this.data.scanning) {
      return;
    }

    this.setData({
      scanning: true,
      deviceList: [],
      connectError: ''
    });

    wx.startBluetoothDevicesDiscovery({
      allowDuplicatesKey: false,
      success: () => {
        console.log('开始扫描设备');
        wx.showToast({
          title: '正在扫描...',
          icon: 'loading',
          duration: 10000
        });

        // 监听设备发现
        this.onDeviceFound();
      },
      fail: (err) => {
        console.error('扫描失败:', err);
        this.setData({
          scanning: false,
          connectError: '扫描失败，请重试'
        });
      }
    });
  },

  // 发现设备
  onDeviceFound() {
    wx.onBluetoothDeviceFound((res) => {
      console.log('发现设备:', res.devices);
      const devices = res.devices;

      // 显示所有发现的蓝牙设备
      const newDeviceList = [...this.data.deviceList];
      devices.forEach(device => {
        // 去重
        const exists = newDeviceList.some(d => d.deviceId === device.deviceId);
        if (!exists) {
          // 尝试从多个来源获取设备名称
          let deviceName = '';

          // 优先使用 device.name
          if (device.name && device.name.trim()) {
            deviceName = device.name.trim();
          }
          // 其次使用 device.localName
          else if (device.localName && device.localName.trim()) {
            deviceName = device.localName.trim();
          }

          // 如果没有名称,显示"未知设备"
          if (!deviceName) {
            deviceName = '未知设备';
          }

          console.log('设备名称:', deviceName);

          newDeviceList.push({
            deviceId: device.deviceId,
            name: deviceName,
            RSSI: device.RSSI || 0,
            advertisData: device.advertisData
          });
        }
      });

      this.setData({
        deviceList: newDeviceList
      });
    });

    // 10秒后停止扫描
    setTimeout(() => {
      if (this.data.scanning) {
        wx.stopBluetoothDevicesDiscovery({
          success: () => {
            console.log('扫描停止');
            this.setData({
              scanning: false
            });
            if (this.data.deviceList.length === 0) {
              wx.showToast({
                title: '未发现蓝牙设备',
                icon: 'none'
              });
            } else {
              wx.showToast({
                title: `发现 ${this.data.deviceList.length} 个设备`,
                icon: 'none'
              });
            }
          }
        });
      }
    }, 10000);
  },

  // 连接设备
  connectDevice(e) {
    const deviceId = e.currentTarget.dataset.deviceid;
    const deviceName = e.currentTarget.dataset.name;

    this.setData({
      connecting: true,
      connectError: ''
    });

    wx.showLoading({
      title: '连接中...',
      mask: true
    });

    wx.createBLEConnection({
      deviceId: deviceId,
      success: (res) => {
        console.log('连接成功:', res);
        wx.hideLoading();

        // 保存设备信息
        wx.setStorageSync('wristband_device', {
          deviceId: deviceId,
          name: deviceName
        });

        this.setData({
          wristbandConnected: true,
          wristbandDeviceId: deviceId,
          wristbandName: deviceName,
          connecting: false
        });

        wx.showToast({
          title: '连接成功',
          icon: 'success'
        });

        // 开始监听数据
        this.startMonitoring();
      },
      fail: (err) => {
        console.error('连接失败:', err);
        wx.hideLoading();
        this.setData({
          connecting: false,
          connectError: '连接失败，请重试'
        });
        wx.showToast({
          title: '连接失败',
          icon: 'none'
        });
      }
    });
  },

  // 断开连接
  disconnectDevice() {
    if (this.data.wristbandDeviceId) {
      wx.closeBLEConnection({
        deviceId: this.data.wristbandDeviceId,
        success: () => {
          console.log('已断开连接');
          wx.removeStorageSync('wristband_device');
          this.setData({
            wristbandConnected: false,
            wristbandDeviceId: '',
            wristbandName: '',
            currentHeartRate: '--',
            currentTension: '--',
            currentMovement: '--',
            batteryLevel: '--'
          });

          wx.showToast({
            title: '已断开连接',
            icon: 'success'
          });
        }
      });
    }
  },

  // 开始监听数据
  startMonitoring() {
    // 模拟接收手环数据（实际需要根据手环协议实现）
    this.monitorTimer = setInterval(() => {
      if (!this.data.wristbandConnected) {
        clearInterval(this.monitorTimer);
        return;
      }

      // 模拟数据更新（实际应从蓝牙读取）
      this.setData({
        currentHeartRate: Math.floor(Math.random() * (90 - 60) + 60),
        currentTension: Math.floor(Math.random() * 100),
        currentMovement: Math.floor(Math.random() * 100),
        batteryLevel: Math.floor(Math.random() * (100 - 20) + 20)
      });

      // 这里可以添加将数据上传到云函数的逻辑
      this.uploadWristbandData();

    }, this.data.syncInterval);
  },

  // 上传手环数据到云函数
  uploadWristbandData() {
    if (!this.data.wristbandConnected) {
      return;
    }

    wx.cloud.callFunction({
      name: 'receiveWristbandData',
      data: {
        action: 'processData',
        data: {
          openid: app.globalData.openid,
          deviceId: this.data.wristbandDeviceId,
          dataType: 'heart_rate',
          value: parseInt(this.data.currentHeartRate),
          timestamp: Date.now()
        }
      }
    }).then(res => {
      console.log('数据上传成功:', res);
    }).catch(err => {
      console.error('数据上传失败:', err);
    });
  },

  // 加载设置
  loadSettings() {
    try {
      const settings = wx.getStorageSync('wristband_settings') || {};
      this.setData({
        heartRateMonitoring: settings.heartRateMonitoring !== false,
        edaMonitoring: settings.edaMonitoring !== false,
        movementMonitoring: settings.movementMonitoring !== false,
        vibrationEnabled: settings.vibrationEnabled !== false,
        notificationEnabled: settings.notificationEnabled !== false,
        autoSync: settings.autoSync !== false,
        syncInterval: settings.syncInterval || 5000
      });

      // 加载已连接设备
      const savedDevice = wx.getStorageSync('wristband_device');
      if (savedDevice) {
        this.setData({
          wristbandDeviceId: savedDevice.deviceId,
          wristbandName: savedDevice.name
        });
      }
    } catch (err) {
      console.error('加载设置失败:', err);
    }
  },

  // 保存设置
  saveSettings() {
    const settings = {
      heartRateMonitoring: this.data.heartRateMonitoring,
      edaMonitoring: this.data.edaMonitoring,
      movementMonitoring: this.data.movementMonitoring,
      vibrationEnabled: this.data.vibrationEnabled,
      notificationEnabled: this.data.notificationEnabled,
      autoSync: this.data.autoSync,
      syncInterval: this.data.syncInterval
    };

    try {
      wx.setStorageSync('wristband_settings', settings);
      wx.showToast({
        title: '设置已保存',
        icon: 'success'
      });
    } catch (err) {
      console.error('保存设置失败:', err);
      wx.showToast({
        title: '保存失败',
        icon: 'none'
      });
    }
  },

  // 切换开关
  toggleSwitch(e) {
    const key = e.currentTarget.dataset.key;
    const value = e.detail.value;
    this.setData({
      [key]: value
    });
    this.saveSettings();
  },

  // 更改同步间隔
  changeSyncInterval(e) {
    this.setData({
      syncInterval: parseInt(e.detail.value)
    });
    this.saveSettings();

    // 重启监听
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.startMonitoring();
    }
  },

  // 测试手环功能
  testWristband() {
    if (!this.data.wristbandConnected) {
      wx.showToast({
        title: '请先连接手环',
        icon: 'none'
      });
      return;
    }

    wx.showLoading({
      title: '测试中...',
      mask: true
    });

    // 模拟测试
    setTimeout(() => {
      wx.hideLoading();
      wx.showToast({
        title: '测试成功',
        icon: 'success'
      });
    }, 2000);
  },

  // 同步历史数据
  syncHistory() {
    if (!this.data.wristbandConnected) {
      wx.showToast({
        title: '请先连接手环',
        icon: 'none'
      });
      return;
    }

    wx.showLoading({
      title: '同步中...',
      mask: true
    });

    // 模拟同步
    setTimeout(() => {
      wx.hideLoading();
      wx.showToast({
        title: '同步完成',
        icon: 'success'
      });
    }, 3000);
  }
});
