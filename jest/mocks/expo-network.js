// Stand-in for expo-network. Tests set the connection with __setState.
const NetworkStateType = {
  NONE: 'NONE',
  UNKNOWN: 'UNKNOWN',
  CELLULAR: 'CELLULAR',
  WIFI: 'WIFI',
  BLUETOOTH: 'BLUETOOTH',
  ETHERNET: 'ETHERNET',
  WIMAX: 'WIMAX',
  VPN: 'VPN',
  OTHER: 'OTHER',
};

const WIFI = { type: NetworkStateType.WIFI, isConnected: true, isInternetReachable: true };
let state = { ...WIFI };

module.exports = {
  NetworkStateType,
  getNetworkStateAsync: jest.fn(async () => ({ ...state })),
  __setState(next) {
    state = { ...next };
  },
  /** Back to Wi-Fi with internet. */
  __reset() {
    state = { ...WIFI };
  },
};
