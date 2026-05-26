import { useEffect, useRef } from "react";
import { Animated, StyleProp, StyleSheet, View, ViewStyle } from "react-native";

export function AnimatedProgressBar({
  percent,
  trackStyle,
  fillStyle,
  danger
}: {
  percent: number;
  trackStyle?: StyleProp<ViewStyle>;
  fillStyle?: StyleProp<ViewStyle>;
  danger?: boolean;
}) {
  const width = useRef(new Animated.Value(0)).current;
  const clamped = Math.min(100, Math.max(0, percent));

  useEffect(() => {
    Animated.timing(width, {
      toValue: clamped,
      duration: 480,
      useNativeDriver: false
    }).start();
  }, [clamped, width]);

  const animatedWidth = width.interpolate({
    inputRange: [0, 100],
    outputRange: ["0%", "100%"]
  });

  return (
    <View style={[styles.track, trackStyle]}>
      <Animated.View style={[styles.fill, danger && styles.fillDanger, fillStyle, { width: animatedWidth }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { backgroundColor: "#E2E8F0", borderRadius: 8, height: 10, overflow: "hidden", width: "100%" },
  fill: { backgroundColor: "#FACC15", height: "100%" },
  fillDanger: { backgroundColor: "#FB7185" }
});
