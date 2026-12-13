import { StyleSheet, View } from 'react-native';

import appIconSource from '@/assets/images/app-icon.png';
import { Image } from '@/components/ui/Image';
import { Text } from '@/components/ui/Text';
import { layout, radius, space } from '@/design';
import { useOrientation } from '@/hooks/useOrientation';
import { useT } from '@/i18n';
import { MOD_VERSION } from '@/utils/modVersion';

/** 产品名不进 i18n：它是标识本身，任何语言下都读作 MusicFree */
const APP_NAME = 'MusicFree';

/** 应用图标边长（dp）：全页最大的图形元素 */
const APP_ICON_SIZE = 64;

/** 横屏下的图标边长（dp）：垂直空间稀缺，缩一档配合横排 */
const APP_ICON_SIZE_LANDSCAPE = 56;

/**
 * 关于页抬头：应用图标、名称与当前版本
 * 横屏改横排：竖排居中会吃掉一半以上可视高度，首屏连一个功能行都露不出来
 */
export function AppIdentity() {
    const t = useT();
    const landscape = useOrientation() === 'landscape';
    const iconSize = landscape ? APP_ICON_SIZE_LANDSCAPE : APP_ICON_SIZE;

    return (
        <View style={[styles.root, landscape ? styles.rootLandscape : null]}>
            {/* 纯标识：名称由紧邻的文本承载，读屏再念一遍图标只是噪音 */}
            <Image
                source={appIconSource}
                style={[styles.icon, { width: iconSize, height: iconSize }]}
                contentFit="contain"
                pointerEvents="none"
            />
            <View style={landscape ? styles.textsLandscape : styles.texts}>
                <Text size="xl" weight="bold">
                    {APP_NAME}
                </Text>
                <Text size="sm" color="textSecondary">
                    {t('about.versionLine', { version: MOD_VERSION })}
                </Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: layout.screenGutter,
        paddingVertical: space.xl,
    },
    rootLandscape: {
        flexDirection: 'row',
        gap: space.lg,
        paddingVertical: space.lg,
    },
    texts: {
        alignItems: 'center',
        gap: space.xs,
    },
    // 横屏把文本推到行首
    textsLandscape: {
        flex: 1,
        alignItems: 'flex-start',
        gap: space.xs,
    },
    icon: {
        borderRadius: radius.xl,
    },
});
