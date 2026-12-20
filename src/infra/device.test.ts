/**
 * 华为 / 荣耀（EMUI / HarmonyOS / MagicOS）品牌识别：仅 Android 上判定
 */
const mockState = {
    os: 'android',
    brand: 'HUAWEI',
    manufacturer: 'HUAWEI',
};

jest.mock('react-native', () => ({
    Platform: {
        get OS() {
            return mockState.os;
        },
    },
}));
jest.mock('react-native-device-info', () => ({
    __esModule: true,
    default: {
        getVersion: () => '1.0.0',
        getBuildNumber: () => '1',
        getSystemVersion: () => '14',
        getModel: () => 'test',
        getBrand: () => mockState.brand,
        getManufacturerSync: () => mockState.manufacturer,
    },
}));

function loadDevice() {
    jest.resetModules();
    return require('@/infra/device') as typeof import('@/infra/device');
}

it.each([
    ['android', 'HUAWEI', 'HUAWEI', true],
    ['android', 'HONOR', 'HONOR', true],
    ['android', 'HUAWEI', 'HARMONY', true],
    ['android', 'Xiaomi', 'Xiaomi', false],
    ['ios', 'HUAWEI', 'HUAWEI', false],
])(
    'os=%s brand=%s manufacturer=%s → %s',
    (os, brand, manufacturer, expected) => {
        mockState.os = os;
        mockState.brand = brand;
        mockState.manufacturer = manufacturer;
        expect(loadDevice().isHuaweiFamily).toBe(expected);
    },
);
