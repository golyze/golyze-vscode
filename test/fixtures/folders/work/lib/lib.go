package lib

import "fmt"

func Log(format string, args ...any) {
	fmt.Println(format, args)
}
