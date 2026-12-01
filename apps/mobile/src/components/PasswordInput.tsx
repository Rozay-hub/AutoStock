import React, { forwardRef, useEffect, useRef, useState } from 'react';
import { View, TextInput, Text, Pressable, StyleSheet, type TextInputProps, type StyleProp, type ViewStyle } from 'react-native';
import { colorTokens } from '../theme/tokens';

/**
 * Password field with a Show / Hide toggle, so people can check what they typed.
 * Drop-in for <TextInput secureTextEntry />: pass the same style and props.
 */
export const PasswordInput = forwardRef<TextInput, TextInputProps & { containerStyle?: StyleProp<ViewStyle> }>(
  ({ style, containerStyle, onSelectionChange, ...props }, ref) => {
    const [revealed, setRevealed] = useState(false);
    // Toggling secureTextEntry moves the cursor to the start on Android, so remember it and put it back.
    const lastSelection = useRef<{ start: number; end: number } | null>(null);
    const [restoreSelection, setRestoreSelection] = useState<{ start: number; end: number } | undefined>(undefined);
    useEffect(() => {
      if (!restoreSelection) return;
      const t = setTimeout(() => setRestoreSelection(undefined), 50);
      return () => clearTimeout(t);
    }, [restoreSelection]);
    const toggle = () => {
      const len = typeof props.value === 'string' ? props.value.length : 0;
      setRestoreSelection(lastSelection.current ?? { start: len, end: len });
      setRevealed((v) => !v);
    };
    return (
      <View style={[styles.wrap, containerStyle]}>
        <TextInput
          ref={ref}
          {...props}
          style={[style, styles.input]}
          secureTextEntry={!revealed}
          selection={restoreSelection}
          onSelectionChange={(e) => {
            lastSelection.current = e.nativeEvent.selection;
            onSelectionChange?.(e);
          }}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          onPress={toggle}
          style={styles.toggle}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
          accessibilityState={{ selected: revealed }}
        >
          <Text style={styles.toggleText}>{revealed ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
    );
  }
);

PasswordInput.displayName = 'PasswordInput';

const styles = StyleSheet.create({
  wrap: { position: 'relative', justifyContent: 'center' },
  input: { paddingRight: 64 },
  toggle: { position: 'absolute', right: 6, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 4 },
  toggleText: { fontSize: 13, fontWeight: '600', color: colorTokens.textMuted },
});
